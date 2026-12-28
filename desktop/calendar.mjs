// 日历是临时数据源。独立工具通过 EventKit 读取，主进程只保存开关，
// 不把标题、系统日历 ID 或提醒确认记录放进 companion.json。
import childProcess from 'node:child_process'
import { dayKey } from './briefing.mjs'

const minute = 60000

export function readCalendar(tool, request, signal) {
  return new Promise((resolve) => {
    childProcess.execFile(
      tool,
      [request ? '--request' : '--read'],
      { signal, timeout: request ? 120000 : 15000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return resolve({ status: error.code === 'ENOENT' ? 'missing' : 'error' })
        try {
          resolve(JSON.parse(stdout))
        } catch {
          resolve({ status: 'error' })
        }
      },
    )
  })
}

export function eventsFrom(rows) {
  const seen = new Map()
  for (const row of rows) {
    const { start, end, key, title, allDay } = row ?? {}
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      end < start ||
      typeof key !== 'string' ||
      !key ||
      typeof title !== 'string' ||
      typeof allDay !== 'boolean'
    )
      continue
    // 同一个重复日程的各次开始时间不同。改期后也应按新时间重新提醒。
    const id = key + '@' + start
    seen.set(id, { id, start, end, allDay, title: title.trim().slice(0, 160) || '未命名日程' })
  }
  return [...seen.values()].sort((a, b) => a.start - b.start)
}

// 时钟由主进程现有的 tick 推进，原生日历每分钟最多查一次。
// check 每秒只比较时间，不为每个会议单独创建计时器。
export function calendarMonitor(read, onChange, clock = () => Date.now()) {
  let events = [],
    status = 'off',
    pending,
    sleeping = false,
    next = 0,
    day,
    due = []
  const handled = new Map()
  // 点击用的 token 随气泡切换而变，响铃则按事件实例去重。仅保留未开始的记录。
  const announced = new Map()
  let token = 0,
    canDelay = false
  // 一次展示十分钟内所有待提醒的会议。队首对应按钮，其他会议同时可见，
  // 无需用户先确认第一场。查询期间只能移除旧项，不能依据旧快照引入新提醒。
  function check(now, forceBroadcast = false) {
    const current = (pending ? due : events).filter(
      (e) =>
        !e.allDay &&
        e.start > now &&
        e.start <= now + 10 * minute &&
        (handled.get(e.id) ?? 0) <= now,
    )
    const later = !!current.length && current[0].start > now + 5 * minute
    if (
      !forceBroadcast &&
      later === canDelay &&
      current.length === due.length &&
      current.every((e, i) => e === due[i])
    )
      return
    canDelay = later
    if (current[0]?.id !== due[0]?.id) token++
    due = current
    onChange()
  }
  function cancel() {
    // execFile 收到 abort 会终止子进程。回调仍可能在事件循环中排队，因此还要比对请求身份。
    pending?.abort()
    pending = undefined
  }
  async function refresh(request = false) {
    if (status === 'off' || pending || sleeping) return
    const controller = new AbortController()
    pending = controller
    const run = async (ask) => {
      try {
        return await read(ask, controller.signal)
      } catch {
        return { status: 'error' }
      }
    }
    let result = await run(request)
    if (pending !== controller) return
    // 即便已经授权，--request 也只返回权限状态。关闭开关后不再启动 --read。
    if (request && result?.status === 'ready') result = await run(false)
    if (pending !== controller) return
    pending = undefined
    const now = clock()
    next = now + minute
    for (const [id, start] of announced) if (start <= now) announced.delete(id)
    const before = status
    status = ['ready', 'denied', 'writeOnly', 'unrequested', 'missing'].includes(result?.status)
      ? result.status
      : 'error'
    const rows = status === 'ready' && Array.isArray(result.events) ? eventsFrom(result.events) : []
    const changed = JSON.stringify(rows) !== JSON.stringify(events)
    if (changed) {
      events = rows
      const ids = new Set(rows.map((e) => e.id))
      if (status === 'ready') for (const id of handled.keys()) if (!ids.has(id)) handled.delete(id)
    }
    // 读取期间首场可能刚好开始，旧队列会先移除它。即使返回的数据相同，
    // 只要还有待提醒的会议，就在刷新结束时重新核对系统通知摘要。
    check(now, changed || before !== status || due.length > 0)
  }
  // 清除睡前的事件与气泡，保留本次会话的推迟、确认与提示音记录。
  function invalidate() {
    cancel()
    events = []
    due = []
    canDelay = false
    status = 'loading'
  }
  function stop() {
    invalidate()
    sleeping = false
    handled.clear()
    announced.clear()
    status = 'off'
  }
  return {
    stop,
    suspend() {
      if (status === 'off') return
      sleeping = true
      invalidate()
      onChange()
    },
    takeCue() {
      if (pending) return false
      // 同一批只响一次，逐场记账。确认队首后已经看过的下一场不会再响。
      let fresh = false
      for (const event of due) {
        if (announced.has(event.id)) continue
        announced.set(event.id, event.start)
        fresh = true
      }
      return fresh
    },
    enable(enabled, request = false) {
      stop()
      if (enabled) {
        status = 'loading'
        day = dayKey(new Date(clock()))
        void refresh(request)
      }
      onChange()
    },
    tick(force = false) {
      if (status === 'off') return
      const now = clock()
      const today = dayKey(new Date(now))
      // 唤醒或跨日必须先作废旧数据。刷新等待期间，普通 tick 也不能提前检查旧会议。
      if (sleeping && !force) return
      if (force || day !== today) {
        day = today
        sleeping = false
        invalidate()
        onChange()
        void refresh()
        return
      }
      if (now >= next) void refresh()
      if (status === 'ready') check(now)
    },
    // 知道了只影响这一次。稍后提醒不能越过开始时间。
    acknowledge(id, later) {
      const tip = due[0]
      if (!tip || 'calendar-' + token !== id) return
      const now = clock()
      if (later && tip.start <= now + 5 * minute) return check(now)
      if (later) announced.delete(tip.id)
      handled.set(tip.id, later ? now + 5 * minute : Infinity)
      check(now)
    },
    get tip() {
      const tip = due[0]
      if (!tip) return
      return {
        id: 'calendar-' + token,
        title: tip.title,
        calendarStart: tip.start,
        others: due.slice(1).map(({ title, start }) => ({ title, start })),
        canDelay,
        task: false,
      }
    },
    get refreshing() {
      return !!pending
    },
    get status() {
      return status
    },
    today() {
      const start = new Date(clock())
      start.setHours(0, 0, 0, 0)
      const end = new Date(start)
      end.setDate(end.getDate() + 1)
      // 传给小窝的只包含展示字段，系统标识始终留在主进程。
      return events
        .filter((e) => e.start < +end && (e.end > +start || e.start >= +start))
        .map(({ title, start, end, allDay }) => ({ title, start, end, allDay }))
    },
  }
}
