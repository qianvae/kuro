import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarMonitor, eventsFrom } from '../desktop/calendar.mjs'
import { initial, newCue } from '../desktop/state.mjs'

const minute = 60000
const base = +new Date(2026, 11, 15, 10)
const meeting = (key, start, allDay = false) => ({
  key,
  start,
  title: '示例日程' + key,
  end: start + minute * 30,
  allDay,
})
const flush = () => new Promise((resolve) => setImmediate(resolve))
test('只在主动打开时申请授权，拒绝访问后不重复询问，关闭后不再轮询', async () => {
  const modes = []
  const monitor = calendarMonitor(
    async (request) => {
      modes.push(request)
      return { status: 'denied' }
    },
    () => {},
  )
  monitor.tick()
  monitor.enable(true, true)
  await flush()
  assert.equal(monitor.status, 'denied')
  monitor.tick(true)
  await flush()
  monitor.enable(false)
  monitor.tick(true)
  assert.deepEqual(modes, [true, false])
  assert.equal(monitor.status, 'off')
})
test('全天日程不弹窗，定时日程提前十分钟提醒，稍后提醒、关闭和重复会议互不影响', async () => {
  let now = base
  const start = base + 11 * minute
  const events = [
    meeting('a', start),
    meeting('a', start),
    meeting('a', start + minute),
    meeting('b', base + minute, true),
  ]
  const monitor = calendarMonitor(
    async () => ({ status: 'ready', events }),
    () => {},
    () => now,
  )
  monitor.enable(true)
  await flush()
  assert.equal(monitor.today().length, 3)
  assert.equal(monitor.tip, undefined)
  now += minute
  monitor.tick()
  assert.equal(monitor.tip.calendarStart, start)
  const id = monitor.tip.id
  assert.equal(newCue(initial(), { ...initial(), alerts: [monitor.tip] }), 'task')
  monitor.acknowledge(id, true)
  assert.equal(monitor.tip, undefined)
  now += minute
  monitor.tick()
  assert.equal(monitor.tip.calendarStart, start + minute)
  monitor.acknowledge(id, false)
  assert.ok(monitor.tip)
  monitor.acknowledge(monitor.tip.id, false)
  now += 4 * minute
  monitor.tick()
  assert.equal(monitor.tip.calendarStart, start)
  assert.equal(monitor.tip.canDelay, false)
  monitor.acknowledge(monitor.tip.id, true)
  assert.ok(monitor.tip)
  now = start
  monitor.tick()
  assert.equal(monitor.tip, undefined)
})
test('跨午夜可提醒次日会议，过夜事件仍在今日列表，改期与撤销即时生效', async () => {
  let now = +new Date(2026, 11, 15, 23, 58)
  let events = [meeting('a', now - 5 * minute), meeting('b', now + 4 * minute)]
  const monitor = calendarMonitor(
    async () => ({ status: 'ready', events }),
    () => {},
    () => now,
  )
  monitor.enable(true)
  await flush()
  assert.equal(monitor.today().length, 1)
  assert.equal(monitor.tip.title, '示例日程b')
  assert.ok(!('key' in monitor.tip))
  now += 2 * minute
  monitor.tick()
  await flush()
  assert.equal(monitor.today().length, 2)
  monitor.acknowledge(monitor.tip.id, false)
  events = [meeting('b', now + 8 * minute)]
  monitor.tick(true)
  await flush()
  assert.equal(monitor.tip.calendarStart, now + 8 * minute)
  events = []
  monitor.tick(true)
  await flush()
  assert.equal(monitor.tip, undefined)
})
test('权限关闭后丢弃迟到的查询，过滤无效日程', async () => {
  let resolve
  const monitor = calendarMonitor(
    () =>
      new Promise((done) => {
        resolve = done
      }),
    () => {},
  )
  monitor.enable(true)
  monitor.enable(false)
  resolve({ status: 'ready', events: [meeting('a', Date.now() + minute)] })
  await flush()
  assert.deepEqual(monitor.today(), [])
  assert.equal(monitor.tip, undefined)
  assert.deepEqual(eventsFrom([null, {}, meeting('a', NaN)]), [])
})
