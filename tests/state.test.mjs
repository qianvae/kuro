import test from 'node:test'
import assert from 'node:assert/strict'
import { napPhase, initial, update, snapshot, playDuration, newCue } from '../desktop/state.mjs'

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

// 通过传入时间快进整个周期。即使两条提醒同名，推迟和删除也只能影响对应的 ID。
const custom = {
  type: 'addReminder',
  id: 'shoulders',
  value: { title: '  放松一下肩颈  ', minutes: 37 },
}
test('自定义提醒保存即开启，重启后保留进度，推迟一次不改变周期', () => {
  const old = initial()
  const added = update(old, custom, 1000)
  const restored = JSON.parse(JSON.stringify(snapshot(added)))
  assert.deepEqual(restored.reminders.slice(1), old.reminders)
  const due = 1000 + 37 * 60000
  assert.deepEqual(restored.reminders[0], {
    id: custom.id,
    title: '放松一下肩颈',
    minutes: 37,
    custom: true,
    next: due,
  })
  assert.equal(tick(restored, due - 1), restored)
  const ringing = tick(restored, due)
  assert.equal(newCue(restored, ringing), undefined)
  const later = update(ringing, { type: 'snooze', id: custom.id }, due)
  assert.equal(later.alerts.length, 0)
  assert.equal(later.reminders[0].next, due + 600000)
  const again = tick(later, due + 600000)
  assert.equal(again.alerts.length, 1)
  assert.equal(again.reminders[0].next, due + 600000 + 37 * 60000)
})

test('同名提醒独立计时，改名同步待处理气泡，删除只清理自身', () => {
  const two = update(update(initial(), custom, 0), { ...custom, id: 'other' }, 0)
  const due = tick(two, 37 * 60000)
  const renamed = update(
    due,
    { type: 'editReminder', id: custom.id, value: { title: '活动肩膀', minutes: 37 } },
    37 * 60000 + 42,
  )
  assert.deepEqual(
    renamed.alerts.map((a) => a.title),
    ['放松一下肩颈', '活动肩膀'],
  )
  assert.equal(renamed.reminders[1].next, 74 * 60000)
  const removed = update(renamed, { type: 'deleteReminder', id: custom.id })
  assert.deepEqual(
    removed.alerts.map((a) => a.id),
    ['other'],
  )
  assert.ok(!removed.reminders.some((r) => r.id === custom.id))
  assert.equal(tick(removed, 74 * 60000).alerts.length, 1)
})

test('安静时跳过生活提醒，修改间隔重新计时，关闭后编辑不会重启', () => {
  const enabled = update(initial(), custom, 0)
  const quiet = update(enabled, { type: 'quiet', value: true })
  const silent = tick(quiet, 37 * 60000)
  assert.equal(silent.alerts.length, 0)
  const awake = update(silent, { type: 'quiet', value: false })
  const due = tick(awake, 74 * 60000)
  assert.equal(due.alerts.length, 1)
  const edit = { type: 'editReminder', id: custom.id, value: { title: '活动肩膀', minutes: 1440 } }
  const reset = update(due, edit, 5000000)
  assert.equal(reset.alerts.length, 0)
  assert.equal(reset.reminders[0].next, 5000000 + 1440 * 60000)
  const off = update(reset, {
    type: 'reminder',
    id: custom.id,
    value: { enabled: false, minutes: 1440 },
  })
  const changed = update(off, { ...edit, value: { title: '肩颈', minutes: 1 } })
  assert.equal(changed.reminders[0].next, 0)
  assert.equal(tick(changed, 999999999), changed)
})

test('拒绝无效内容、间隔和重复 ID，默认提醒不能被改名或删除', () => {
  const s = task()
  for (const id of ['a', 'water', '', null]) assert.equal(update(s, { ...custom, id }), s)
  for (const title of ['', '   ', 'x'.repeat(31), null])
    assert.equal(update(s, { ...custom, value: { title, minutes: 20 } }), s)
  for (const minutes of [0, 1.1, 1441, Infinity, NaN, '60', null]) {
    assert.equal(update(s, { ...custom, value: { title: '肩颈', minutes } }), s)
    assert.equal(update(s, { ...water, value: { enabled: true, minutes } }), s)
  }
  for (const type of ['deleteReminder', 'editReminder'])
    assert.equal(update(s, { ...custom, type, id: 'water' }), s)
})

test('每日换装默认开启，只保存开关，不影响任务和当前动作', () => {
  const playing = update(task(), { type: 'activity', value: 'play' }, 1000)
  assert.equal(playing.dailyOutfit, true)
  const off = update(playing, { type: 'dailyOutfit', value: false })
  assert.deepEqual(off, { ...playing, dailyOutfit: false })
  assert.equal(snapshot(off).dailyOutfit, false)
  assert.equal(newCue(playing, off), undefined)
  assert.equal(update(off, { type: 'dailyOutfit', value: 'false' }), off)
})

test('编辑到期任务只改标题，保留原气泡和已响状态，关闭后不会重响', () => {
  const due = tick(task(), 2000)
  const renamed = update(due, { type: 'editTask', id: 'a', value: { title: ' 例会 ' } }, 3000)
  assert.equal(due.tasks[0].title, '开会')
  assert.deepEqual(renamed.tasks, [{ ...due.tasks[0], title: '例会' }])
  assert.deepEqual(renamed.alerts, [{ id: 'a', title: '例会', task: true }])
  assert.equal(newCue(due, renamed), undefined)
  const dismissed = update(renamed, { type: 'dismiss', id: 'a' }, 3100)
  const silent = update(
    dismissed,
    { type: 'editTask', id: 'a', value: { title: '改名', due: 2000 } },
    3200,
  )
  assert.deepEqual(tick(silent, 4000).alerts, [])
})

test('改期撤掉旧气泡，仅在新时间提醒一次，清空后不再触发', () => {
  const due = tick(update(task(), water, 0), 60000)
  const edit = (s, at) =>
    update(s, { type: 'editTask', id: 'a', value: { title: '周会', due: at } }, 61000)
  const later = edit(due, 75000)
  assert.deepEqual(
    later.alerts.map((a) => a.id),
    ['water'],
  )
  assert.equal(later.tasks[0].fired, false)
  const before = tick(snapshot(later), 74999)
  const after = tick(before, 75000)
  assert.equal(newCue(before, after), 'task')
  assert.deepEqual(
    tick(after, 76000).alerts.map((a) => a.id),
    ['water', 'a'],
  )
  const cleared = edit(due, 0)
  assert.equal(cleared.tasks[0].due, 0)
  assert.deepEqual(
    tick(cleared, 75000).alerts.map((a) => a.id),
    ['water'],
  )
})

test('编辑保留推迟后的精确时间与完成状态，撤销完成才恢复未来提醒', () => {
  const snoozed = update(tick(task(), 2000), { type: 'snooze', id: 'a' }, 2123)
  const renamed = update(snoozed, { type: 'editTask', id: 'a', value: { title: '开晨会' } }, 4000)
  assert.equal(renamed.tasks[0].due, 602123)
  const done = update(renamed, { type: 'done', id: 'a' }, 4500)
  const changed = update(
    done,
    { type: 'editTask', id: 'a', value: { title: '开会', due: 9000 } },
    5000,
  )
  assert.deepEqual(changed.tasks, [{ id: 'a', title: '开会', due: 9000, done: true, fired: true }])
  assert.equal(tick(changed, 9000).alerts.length, 0)
  assert.equal(tick(update(changed, { type: 'done', id: 'a' }, 6000), 9000).alerts.length, 1)
})

test('拒绝空任务、非法时间、未知任务和无变化的编辑', () => {
  const s = task()
  for (const value of [
    null,
    {},
    { title: ' ' },
    { title: 'a'.repeat(81) },
    { title: '开会' },
    ...[null, -1, 1500, '3000', NaN, Infinity, 4000.5, 9e15].map((due) => ({ title: '修改', due })),
  ]) {
    assert.equal(update(s, { type: 'editTask', id: 'a', value }, 1500), s)
  }
  assert.equal(update(s, { type: 'editTask', id: 'missing', value: { title: '不存在' } }, 1500), s)
})

test('旧档案默认五分钟自动睡，最后八秒犯困，关闭后不再进入睡姿', () => {
  assert.equal(napPhase(291), undefined)
  assert.equal(napPhase(292), 'drowsy')
  assert.equal(napPhase(299), 'drowsy')
  assert.equal(napPhase(300), 'sleep')
  assert.equal(napPhase(0), undefined)
  assert.equal(napPhase(600, 15), undefined)
  assert.equal(napPhase(1800, 30), 'sleep')
  assert.equal(napPhase(7200, 0), undefined)
  const state = initial()
  delete state.napMinutes
  for (const value of [-1, null, 1, '5', 31])
    assert.equal(update(state, { type: 'napMinutes', value }), state)
  const changed = update(state, { type: 'napMinutes', value: 10 })
  assert.equal(snapshot(changed).napMinutes, 10)
  assert.equal(changed.activity, undefined)
  assert.equal(newCue(state, changed), undefined)
})
