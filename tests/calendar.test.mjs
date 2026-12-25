import test from 'node:test'
import childProcess from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { calendarMonitor, eventsFrom, readCalendar } from '../desktop/calendar.mjs'
import { initial, newCue, orderedAlerts } from '../desktop/state.mjs'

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
  await flush()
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
  await flush()
  assert.equal(monitor.tip.calendarStart, start)
  const id = monitor.tip.id
  assert.ok(monitor.takeCue())
  assert.equal(newCue(initial(), { ...initial(), alerts: [monitor.tip], calendarCue: 1 }), 'task')
  monitor.acknowledge(id, true)
  assert.equal(monitor.tip, undefined)
  now += minute
  monitor.tick()
  await flush()
  assert.equal(monitor.tip.calendarStart, start + minute)
  monitor.acknowledge(id, false)
  assert.ok(monitor.tip)
  monitor.acknowledge(monitor.tip.id, false)
  now += 4 * minute
  monitor.tick()
  await flush()
  assert.equal(monitor.tip.calendarStart, start)
  assert.equal(monitor.tip.canDelay, false)
  monitor.acknowledge(monitor.tip.id, true)
  assert.ok(monitor.tip)
  now = start
  monitor.tick()
  await flush()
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
test('同一时刻的会议成批展示，逐条确认不会多响，推迟只影响首条', async () => {
  let now = base
  const events = ['甲', '乙', '丙'].map((key) => meeting(key, base + 10 * minute))
  const monitor = calendarMonitor(
    async () => ({ status: 'ready', events }),
    () => {},
    () => now,
  )
  monitor.enable(true)
  await flush()
  const first = monitor.tip
  assert.equal(first.title, events[0].title)
  assert.deepEqual(
    first.others,
    events.slice(1).map(({ title, start }) => ({ title, start })),
  )
  assert.equal(monitor.takeCue(), true)
  monitor.acknowledge(first.id, true)
  monitor.acknowledge(first.id, false)
  assert.equal(monitor.tip.title, events[1].title)
  assert.equal(monitor.takeCue(), false)
  monitor.acknowledge(monitor.tip.id, false)
  assert.equal(monitor.tip.title, events[2].title)
  now += 5 * minute
  monitor.tick()
  await flush()
  assert.equal(monitor.tip.title, events[0].title)
  assert.equal(monitor.tip.others.length, 1)
  assert.equal(monitor.takeCue(), true)
  assert.equal(monitor.takeCue(), false)
})

test('常规刷新期间不按旧快照响铃，结果未变化也按返回时间重算', async () => {
  let now = base
  const requests = [],
    seen = []
  const monitor = calendarMonitor(
    () => new Promise((resolve) => requests.push(resolve)),
    () => {
      if (monitor.takeCue()) seen.push(monitor.tip.title)
    },
    () => now,
  )
  const cancelled = meeting('取消', base + 11 * minute)
  const kept = meeting('保留', base + 12 * minute)
  monitor.enable(true)
  requests.shift()({ status: 'ready', events: [cancelled, kept] })
  await flush()
  for (let i = 1; i <= 2; i++) {
    now += minute
    monitor.tick()
    monitor.tick()
    assert.equal(monitor.refreshing, true)
    assert.equal(monitor.tip, undefined)
    assert.deepEqual(seen, [])
    requests.shift()({ status: 'ready', events: [kept] })
    await flush()
  }
  assert.deepEqual(seen, [kept.title])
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

test('授权过程中关闭日历会中止子进程，迟到的允许不能再发起读取', async () => {
  const calls = []
  let finish
  const monitor = calendarMonitor(
    (request, signal) => {
      calls.push({ request, signal })
      return new Promise((resolve) => {
        finish = resolve
      })
    },
    () => {},
  )
  monitor.enable(true, true)
  monitor.enable(false)
  finish({ status: 'ready' })
  await flush()
  assert.equal(calls[0].signal.aborted, true)
  assert.deepEqual(
    calls.map((c) => c.request),
    [true],
  )
  assert.equal(monitor.status, 'off')
})

test('授权成功再单独读取，退出时中止读取并丢弃迟到结果', async () => {
  const calls = []
  let finish
  const monitor = calendarMonitor(
    async (request, signal) => {
      calls.push({ request, signal })
      if (request) return { status: 'ready' }
      return new Promise((resolve) => {
        finish = resolve
      })
    },
    () => {},
  )
  monitor.enable(true, true)
  await flush()
  assert.deepEqual(
    calls.map((c) => c.request),
    [true, false],
  )
  monitor.stop()
  assert.equal(calls[1].signal.aborted, true)
  finish({ status: 'ready', events: [meeting('a', Date.now() + minute)] })
  await flush()
  assert.deepEqual(monitor.today(), [])
})

test('唤醒等新查询，睡前未完成的查询与已取消的旧会议都不能发出提醒', async () => {
  let now = base
  const before = meeting('a', base + 20 * minute)
  const requests = [],
    shown = []
  const monitor = calendarMonitor(
    (_, signal) => new Promise((done) => requests.push({ done, signal })),
    () => {
      if (monitor.tip) shown.push(monitor.tip.title)
    },
    () => now,
  )
  monitor.enable(true)
  requests[0].done({ status: 'ready', events: [before] })
  await flush()
  now += minute
  monitor.tick()
  now = base + 12 * minute
  monitor.tick(true)
  monitor.tick()
  requests[1].done({ status: 'ready', events: [before] })
  await flush()
  assert.deepEqual(shown, [])
  assert.equal(monitor.status, 'loading')
  assert.ok(requests[1].signal.aborted)
  requests[2].done({ status: 'ready', events: [] })
  await flush()
  assert.equal(monitor.status, 'ready')
  assert.deepEqual(shown, [])
})

test('同一会议被打断、刷新、休眠唤醒后只响一次，主动推迟后可再响', async () => {
  let now = base
  const a = meeting('a', base + 10 * minute)
  let events = [a]
  const monitor = calendarMonitor(
    async () => ({ status: 'ready', events }),
    () => {},
    () => now,
  )
  monitor.enable(true)
  await flush()
  assert.equal(monitor.takeCue(), true)
  assert.equal(monitor.takeCue(), false)
  events = [a, meeting('earlier', base + 8 * minute)]
  monitor.tick(true)
  await flush()
  assert.equal(monitor.takeCue(), true)
  monitor.acknowledge(monitor.tip.id, false)
  assert.equal(monitor.tip.title, a.title)
  assert.equal(monitor.takeCue(), false)
  monitor.suspend()
  assert.equal(monitor.tip, undefined)
  monitor.tick(true)
  await flush()
  assert.equal(monitor.takeCue(), false)
  monitor.acknowledge(monitor.tip.id, true)
  now += 5 * minute
  monitor.tick()
  await flush()
  assert.equal(monitor.takeCue(), true)
  assert.equal(monitor.takeCue(), false)
})

test('会议、任务、生活提醒依次展示，保留同类顺序，重新排队不重复触发会议音', () => {
  const water = { id: 'water', task: false },
    eyes = { id: 'eyes', task: false }
  const task = { id: 't', task: true },
    second = { id: 't2', task: true }
  const meeting = { id: 'calendar-7', calendarStart: base + minute, task: false }
  const saved = [water, task, eyes, second]
  assert.deepEqual(orderedAlerts(saved, meeting), [meeting, task, second, water, eyes])
  assert.deepEqual(orderedAlerts(saved), [task, second, water, eyes])
  assert.deepEqual(saved, [water, task, eyes, second])
  const visible = { ...initial(), alerts: [meeting], calendarCue: 1 }
  const interrupted = { ...visible, alerts: [water, meeting] }
  assert.equal(newCue(initial(), visible), 'task')
  assert.equal(newCue(interrupted, visible), undefined)
  assert.equal(newCue({ ...visible, quiet: true, alerts: [] }, visible), undefined)
  assert.equal(newCue({ ...visible, mirrorHidden: true, alerts: [] }, visible), undefined)
  assert.equal(newCue(visible, { ...visible, calendarCue: 2 }), 'task')
})

test('关闭日历实际终止仍在等待的工具进程', { timeout: 5000 }, async (t) => {
  // 保留生产代码传给 execFile 的取消信号。仅替换程序路径与参数，用独立 Node 进程模拟慢查询。
  const launch = childProcess.execFile
  let child
  t.mock.method(childProcess, 'execFile', (_tool, args, options, done) => {
    assert.deepEqual(args, ['--read'])
    child = launch(
      process.execPath,
      ['-e', "console.log('ready'); setInterval(()=>{},1000)"],
      options,
      done,
    )
    return child
  })
  const monitor = calendarMonitor(
    (request, signal) => readCalendar('fixture', request, signal),
    () => {},
  )
  monitor.enable(true)
  t.after(() => {
    if (child.exitCode === null && !child.killed) child.kill()
  })
  await once(child.stdout, 'data')
  // Abort 会额外发出 AbortError。直接订阅 exit，避免 events.once 将错误事件当作等待失败。
  const exit = new Promise((resolve) => child.once('exit', (_, signal) => resolve(signal)))
  monitor.enable(false)
  assert.equal(await exit, 'SIGTERM')
  await flush()
  assert.equal(monitor.status, 'off')
})
