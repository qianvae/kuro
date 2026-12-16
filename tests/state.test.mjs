import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, update, snapshot, playDuration, newCue } from '../desktop/state.mjs'

const tick = (s, t) => update(s, { type: 'tick' }, t)
const task = () =>
  update(initial(), { type: 'add', id: 'a', value: { title: ' 开会 ', due: 2000 } }, 1000)
const water = { type: 'reminder', id: 'water', value: { enabled: true, minutes: 1 } }

test('仅新到的未读消息发声，兼容旧设置，静音和取消静音都不补响', () => {
  const old = initial()
  delete old.sound
  const mail = [{ id: 'news-2026-12-16' }]
  const fresh = { ...old, mail }
  assert.equal(newCue(old, fresh), 'mail')
  assert.equal(newCue(old, { ...fresh, readMail: [mail[0].id] }), undefined)
  assert.equal(newCue(old, { ...fresh, quiet: true }), undefined)
  const muted = snapshot(update(fresh, { type: 'sound', value: false }))
  assert.equal(newCue(old, muted), undefined)
  assert.equal(newCue(muted, update(muted, { type: 'sound', value: true })), undefined)
})

test('任务到期和推迟后再次到期会响，已有提醒、生活提醒和安静陪伴不响', () => {
  const start = update(task(), water, 0)
  const due = tick(start, 2000)
  assert.equal(newCue(start, due), 'task')
  assert.equal(newCue(start, { ...due, quiet: true }), undefined)
  assert.equal(newCue(start, { ...due, sound: false }), undefined)
  const more = tick(due, 60000)
  assert.equal(newCue(due, more), undefined)
  const later = update(more, { type: 'snooze', id: 'a' }, 61000)
  assert.equal(newCue(more, later), undefined)
  const again = tick(later, 661000)
  assert.equal(newCue(later, again), 'task')
  assert.equal(newCue(again, update(again, { type: 'dismiss', id: 'water' })), undefined)
})

test('按时提醒，关闭后重启不重复弹出', () => {
  const s = task()
  assert.equal(tick(s, 1999), s)
  const due = tick(s, 2000)
  assert.equal(due.alerts[0].title, '开会')
  const saved = JSON.parse(JSON.stringify(update(due, { type: 'dismiss', id: 'a' })))
  assert.deepEqual(tick(saved, 50000).alerts, [])
})
test('推迟十分钟后重新弹出，完成任务后移除提醒', () => {
  const later = update(tick(task(), 2000), { type: 'snooze', id: 'a' }, 3000)
  assert.equal(tick(later, 602999).alerts.length, 0)
  const due = tick(later, 603000)
  assert.equal(due.alerts.length, 1)
  const done = update(due, { type: 'done', id: 'a' })
  assert.equal(tick(done, 700000).alerts.length, 0)
  assert.equal(done.tasks[0].done, true)
})
test('提前完成、删除或撤销完成', () => {
  const done = update(task(), { type: 'done', id: 'a' }, 1100)
  assert.equal(tick(done, 3000).alerts.length, 0)
  const reopen = update(done, { type: 'done', id: 'a' }, 1500)
  const due = tick(reopen, 2000)
  assert.equal(due.alerts.length, 1)
  const deleted = update(due, { type: 'delete', id: 'a' })
  assert.deepEqual(deleted.tasks, [])
  assert.deepEqual(deleted.alerts, [])
})
test('长时间睡眠后生活提醒只触发一次，未处理的提醒不会堆积', () => {
  const s = update(initial(), water, 0)
  const wake = tick(s, 3600000)
  assert.equal(wake.alerts.length, 1)
  assert.equal(wake.reminders[0].next, 3660000)
  assert.equal(tick(wake, 3660000).alerts.length, 1)
  const off = update(wake, { ...water, value: { enabled: false, minutes: 1 } })
  assert.equal(tick(off, 5000000).alerts.length, 0)
})
test('安静陪伴只屏蔽生活提醒，任务照常提醒', () => {
  const s = update(update(task(), water, 0), { type: 'quiet', value: true })
  const wake = tick(s, 60000)
  assert.equal(wake.alerts.length, 1)
  assert.equal(wake.alerts[0].id, 'a')
  assert.equal(wake.reminders[0].next, 120000)
})
test('心情仅按时间倒序保存在当前数据里', () => {
  const s = update(initial(), { type: 'mood', value: 3 }, 100)
  const next = update(s, { type: 'mood', value: 0 }, 200)
  assert.deepEqual(next.moods, [
    { mood: 0, at: 200 },
    { mood: 3, at: 100 },
  ])
  assert.equal(s.moods.length, 1)
})

test('趴下睡觉不改变安静模式，生活提醒和任务都能触发', () => {
  const s = update(update(task(), water, 0), { type: 'activity', value: 'sleep' }, 1000)
  const due = tick(s, 60000)
  assert.equal(due.quiet, false)
  assert.equal(due.activity.name, 'sleep')
  assert.deepEqual(
    due.alerts.map((a) => a.id),
    ['a', 'water'],
  )
  assert.equal(update(due, { type: 'activity', value: 'idle' }).activity.name, 'idle')
})

test('再抛一次重新计时，结束后保留安静设置，重新启动不续播', () => {
  const quiet = update(initial(), { type: 'quiet', value: true })
  const toss = { type: 'activity', value: 'play' }
  const first = update(quiet, toss, 1000)
  const next = update(first, toss, 6000)
  assert.equal(tick(next, 1000 + playDuration).activity.since, 6000)
  const done = tick(next, 6000 + playDuration)
  assert.equal(done.activity, undefined)
  assert.equal(done.quiet, true)
  assert.deepEqual(snapshot(next), quiet)
})

test('收藏独立于已读状态，批量已读只处理当次列表，重启保留收藏', () => {
  const id = 'jobs-2026-12-14'
  const star = { type: 'starMail', id }
  const saved = snapshot(update(initial(), star))
  assert.deepEqual(saved.starredMail, [id])
  assert.equal(saved.readMail, undefined)
  const read = update(saved, { type: 'readBatch', value: [id, id, 'news-2026-12-15', 'bad'] })
  assert.deepEqual(read.readMail, [id, 'news-2026-12-15'])
  assert.deepEqual(read.starredMail, [id])
  assert.deepEqual(update(read, star).starredMail, [])
  assert.equal(update(read, { type: 'readBatch', value: [id] }), read)
})
