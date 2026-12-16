// 定时任务使用的本地命令行入口。history 给生成报告的程序提供历史，send 把一份 JSON 报告交给收件箱。
// 它直接写入约定目录，投递时无需启动大壮。参数示例见 README 的“收件箱”。
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync, mkdirSync } from 'node:fs'
import { deliver, reports } from './desktop/inbox.mjs'

const dir = join(homedir(), 'Library', 'Application Support', 'Kuro', 'inbox')
const [action, kind, date, file] = process.argv.slice(2)
try {
  if (!['news', 'jobs'].includes(kind)) throw new Error('请选择 news 或 jobs')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const previous = reports(dir, kind)
  if (action === 'history') {
    const deliveries = previous.map(({ date, items }) => ({
      date,
      status: 'sent',
      items: items.map(({ title, event_key, url }) => ({ title, event_key, url })),
    }))
    console.log(JSON.stringify({ deliveries }))
  } else if (action === 'send' && date && file) {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (previous.some((row) => row.date === date)) throw new Error('本期已投递')
    // 日期检查防止同一期重复发送。资讯还要比较历史 event_key，避免同一事件改标题后隔天再次出现。
    if (kind === 'news') {
      const seen = new Set(previous.flatMap((row) => row.items.map((i) => i.event_key)))
      if (data.items?.some((i) => seen.has(i.event_key))) throw new Error('存在往期已投递事件')
    }
    const id = deliver(dir, { ...data, kind, date })
    console.log(JSON.stringify({ delivered: true, id }))
  } else throw new Error('用法：history news|jobs 或 send news|jobs YYYY-MM-DD 文件.json')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
