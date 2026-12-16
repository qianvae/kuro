import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { deliver, readReport, reports } from '../desktop/inbox.mjs'

const temp = () => mkdtempSync(join(tmpdir(), 'kuro-inbox-'))
const news = {
  kind: 'news',
  date: '2026-12-16',
  summary: '技术速览',
  items: [
    {
      title: '新品',
      detail: '摘要',
      url: 'https://example.org/',
      section: 'AI',
      event_key: 'first',
    },
  ],
}
test('两类报告同日各投一次，不覆盖原文，允许没有新增职位', () => {
  const dir = temp()
  assert.equal(deliver(dir, news), 'news-2026-12-16')
  assert.throws(() => deliver(dir, { ...news, summary: '修改' }), { code: 'EEXIST' })
  assert.equal(readReport(dir, 'news-2026-12-16').summary, news.summary)
  deliver(dir, { ...news, kind: 'jobs', items: [], summary: '本周没有新增' })
  assert.equal(reports(dir).length, 2)
})
test('拒绝非法链接、目录跳转和无效日期，损坏的单封报告不阻塞其他阅读', () => {
  const dir = temp()
  assert.throws(() => readReport(dir, '../companion'))
  assert.throws(() => deliver(dir, { ...news, date: '2026-02-30' }))
  assert.throws(() =>
    deliver(dir, { ...news, items: [{ ...news.items[0], url: 'file:///tmp/test' }] }),
  )
  assert.throws(() => deliver(dir, { ...news, items: [] }))
  deliver(dir, news)
  writeFileSync(join(dir, 'news-2026-12-15.json'), '{')
  assert.throws(() => reports(dir, 'news'))
  let errors = 0
  assert.equal(reports(dir, undefined, () => errors++).length, 1)
  assert.equal(errors, 1)
})
test('投递程序在应用退出时写入，保留去重记录并阻止重复事件', () => {
  const home = temp()
  const file = join(home, 'input.json')
  const run = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, ['deliver.mjs', ...args], {
        env: { ...process.env, HOME: home },
        stdio: 'pipe',
      }),
    )
  writeFileSync(file, JSON.stringify(news))
  assert.equal(run('send', 'news', news.date, file).delivered, true)
  assert.equal(run('history', 'news').deliveries[0].items[0].event_key, 'first')
  assert.throws(() => run('send', 'news', '2026-12-17', file))
  assert.equal(run('history', 'news').deliveries.length, 1)
})
