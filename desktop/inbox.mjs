/**
 * 收件箱的文件协议。命令行负责投递，主进程负责读，两端共用同一套校验。
 * 每期一个文件，ID 由种类和日期组成，例如 jobs-2026-12-14。已读与收藏记录留在应用状态里。
 */
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  linkSync,
  unlinkSync,
  writeFileSync,
  lstatSync,
} from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const kinds = ['news', 'jobs']
const maxBytes = 256 * 1024
function field(value, name, max = 2000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new Error('请检查字段 ' + name)
  return value.trim()
}

// 按允许的字段重建对象。招聘周报允许零个岗位，资讯日报至少要有一条，同一期的事件标识需要唯一。
export function validate({ kind, date, summary, items }) {
  if (
    !kinds.includes(kind) ||
    typeof date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw new Error('报告类型或日期无效')
  if (!Array.isArray(items) || items.length > 100 || (kind === 'news' && !items.length))
    throw new Error('请检查 items 列表')
  const events = new Set()
  const rows = items.map((row) => {
    const title = field(row.title, 'title', 200)
    const detail = field(row.detail, 'detail')
    const url = new URL(field(row.url, 'url', 4096))
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
      throw new Error('仅接受网页链接')
    const item = { title, detail, url: url.href }
    if (kind === 'jobs') return item
    if (!['AI', '前端', 'Node.js'].includes(row.section)) throw new Error('资讯栏目无效')
    const event_key = field(row.event_key, 'event_key', 300)
    if (events.has(event_key)) throw new Error('同一期中事件重复')
    events.add(event_key)
    return { ...item, section: row.section, event_key }
  })
  return { kind, date, summary: field(summary, 'summary', 600), items: rows }
}

// 先校验 ID 再拼路径，只读取大小受限的普通文件。读取后再次校验正文，防止外部编辑导致文件名与内容不符。
export function readReport(dir, id) {
  if (typeof id !== 'string' || !/^(news|jobs)-\d{4}-\d{2}-\d{2}$/.test(id))
    throw new Error('报告编号无效')
  const file = join(dir, id + '.json')
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > maxBytes) throw new Error('报告文件无效')
  const report = validate(JSON.parse(readFileSync(file, 'utf8')))
  if (id !== report.kind + '-' + report.date) throw new Error('报告日期或类型不匹配')
  return { ...report, id, at: stat.mtimeMs }
}

// 桌面端传入 onError，可以跳过坏文件继续显示其他报告。命令行默认抛错，避免基于不完整的历史做去重。
export function reports(dir, kind, onError) {
  const result = []
  for (const name of readdirSync(dir)) {
    if (!/^(news|jobs)-.*\.json$/.test(name) || (kind && !name.startsWith(kind + '-'))) continue
    try {
      result.push(readReport(dir, name.slice(0, -5)))
    } catch (error) {
      if (!onError) throw error
      onError(name, error)
    }
  }
  return result.sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at)
}

// 先完整写入临时文件，再用硬链接发布正式文件名。两个进程竞争同一期时，第二次创建同名链接会失败。
// finally 只移除临时名字。创建成功后正式文件名仍指向相同内容，既是报告，也是这期已送达的记录。
export function deliver(dir, data) {
  const report = validate(data)
  const id = report.kind + '-' + report.date
  const json = JSON.stringify(report)
  if (Buffer.byteLength(json) > maxBytes) throw new Error('报告过长')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const temp = join(dir, randomUUID() + '.tmp')
  writeFileSync(temp, json, { mode: 0o600, flag: 'wx', flush: true })
  try {
    linkSync(temp, join(dir, id + '.json'))
  } finally {
    unlinkSync(temp)
  }
  return readReport(dir, id).id
}
