import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { desktopFixture } from './codex-fixture.mjs'
import { desktopReader } from '../desktop/codex-desktop.mjs'
import { codexTasks } from '../desktop/codex-tasks.mjs'
const home = () => mkdtempSync(join(tmpdir(), 'kuro desk-'))

test('缺少本地状态时不创建任何文件，数据库损坏后可恢复', (t) => {
  const dir = home(),
    r = desktopReader(dir)
  t.after(() => r.close())
  assert.equal(r.poll(0).status, 'missing')
  assert.deepEqual(readdirSync(dir), [])
  const file = join(dir, 'state_5.sqlite')
  writeFileSync(file, 'bad db')
  writeFileSync(join(dir, 'thread_history_1.sqlite'), '')
  assert.equal(r.poll(0).status, 'unavailable')
  renameSync(file, file + '.old')
  const db = desktopFixture(dir, 120)
  t.after(() => db.close())
  assert.equal(r.poll(120000).status, 'ready')
})

test('启动恢复运行任务，不重放旧提醒，排除归档、自动审批、CLI 和过期轮次', (t) => {
  const dir = home(),
    db = desktopFixture(dir, 10000),
    r = desktopReader(dir)
  t.after(() => {
    r.close()
    db.close()
  })
  db.thread('secret', '中文项目')
  db.thread('guardian', '审批', 'guardian_review')
  db.thread('archived', '归档', 'user', 1)
  db.thread('cli', '命令行', 'user', 0, 'codex_cli_rs')
  for (const thread of ['secret', 'guardian', 'archived', 'cli']) db.turn(thread, 'secret-turn')
  db.turn('secret', 'done', 'completed')
  db.turn('secret', 'stale', 'inProgress', 1)
  const { events } = r.poll(10000000)
  assert.equal(events.length, 1)
  assert.equal(events[0].project, '中文项目')
  assert.equal(events[0].kind, 'start')
  assert.doesNotMatch(JSON.stringify(events), /private|secret/)
  assert.deepEqual(r.poll(10001000).events, [])
  db.turn('secret', 'secret-turn', 'completed', 10000, 10003)
  const [done] = r.poll(10003000).events
  assert.equal(done.kind, 'stop')
  assert.equal(done.key, events[0].key)
  assert.equal(done.finished - done.started, 3000)
  assert.deepEqual(r.poll(10004000).events, [])
})

test('短轮次也能识别，同一轮由两路先后上报只通知一次，中断和失败静默收起', (t) => {
  const dir = home(),
    db = desktopFixture(dir, 100),
    r = desktopReader(dir)
  t.after(() => {
    r.close()
    db.close()
  })
  db.thread('x')
  r.poll(100000)
  db.turn('x', 'fast', 'completed', 101, 102)
  const [stop] = r.poll(102000).events
  for (const desktopFirst of [true, false]) {
    const tasks = codexTasks()
    const hook = { kind: 'stop', key: stop.key, project: 'Desk' }
    const results = (desktopFirst ? [stop, hook] : [hook, stop]).map((e) => tasks.accept(e, 102000))
    assert.equal(results.filter((x) => x && x !== true).length, 1)
    assert.equal(tasks.list().length, 1)
    assert.equal(tasks.list()[0].desktop, true)
    assert.equal(tasks.list()[0].started, 101000)
  }
  const tasks = codexTasks()
  for (const status of ['failed', 'interrupted']) db.turn('x', status, 'inProgress', 103)
  for (const event of r.poll(103000).events) tasks.accept(event, 103000)
  assert.equal(tasks.list().length, 2)
  for (const status of ['failed', 'interrupted']) db.turn('x', status, status, 103, 104)
  for (const event of r.poll(104000).events) assert.equal(tasks.accept(event, 104000), true)
  assert.deepEqual(tasks.list(), [])
})

test('由桌面工具创建的会话可以没有首条用户消息，仍按自己的轮次恢复和结束', (t) => {
  const dir = home(),
    db = desktopFixture(dir, 500),
    r = desktopReader(dir)
  t.after(() => {
    r.close()
    db.close()
  })
  db.thread('app', 'Desk', 'agent_created_thread')
  db.thread('review', 'Desk', 'guardian_review')
  for (const thread of ['app', 'review']) db.turn(thread, 'first')
  db.turns.exec('UPDATE thread_turns SET first_user_item_id=NULL')
  const active = r.poll(500000).events
  assert.deepEqual(
    active.map((e) => e.kind),
    ['start'],
  )
  db.turns.exec("UPDATE thread_turns SET status='completed',completed_at=515")
  const done = r.poll(515000).events
  assert.deepEqual(
    done.map((e) => e.kind),
    ['stop'],
  )
  assert.equal(done[0].key, active[0].key)
  assert.equal(done[0].finished - done[0].started, 15000)
})
