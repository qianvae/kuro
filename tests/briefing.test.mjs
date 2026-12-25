import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, update, snapshot, newCue } from '../desktop/state.mjs'
import {
  morningAction,
  todaysTasks,
  latestReport,
  weatherService,
  parseWeather,
} from '../desktop/briefing.mjs'

const at = (hour, minute = 0, date = 16) => +new Date(2026, 11, date, hour, minute)
const show = (state, now) => update(state, { type: 'showMorning' }, now)

test('上午启动或唤醒补发一次，收起或重启不重发，次日重置', () => {
  const base = initial()
  assert.equal(morningAction(base, at(7, 59)), undefined)
  assert.equal(morningAction(base, at(8)), 'showMorning')
  assert.equal(morningAction(base, at(12)), undefined)
  const now = at(10, 35)
  const tip = show(base, now)
  assert.equal(newCue(base, tip), 'mail')
  assert.equal(newCue(tip, tip), undefined)
  assert.equal(morningAction(tip, now + 89999), undefined)
  assert.equal(morningAction(tip, now + 90000), 'closeMorning')
  assert.equal(morningAction(show(base, at(11, 59)), at(12)), 'closeMorning')
  const read = update(tip, { type: 'closeMorning' }, now)
  assert.equal(morningAction(read, at(11)), undefined)
  const saved = snapshot(tip)
  assert.equal(saved.morningUntil, undefined)
  assert.equal(saved.morningDay, '2026-12-16')
  assert.equal(morningAction(saved, at(11)), undefined)
  assert.equal(morningAction(saved, at(9, 0, 17)), 'showMorning')
})

test('晨报被会议挡住时打开日程也记已读，提前查看或只关闭不吞掉定时提醒', () => {
  const base = initial()
  const read = (time) => update(base, { type: 'readMorning' }, time)
  assert.equal(morningAction(read(at(7, 59)), at(8)), 'showMorning')
  assert.equal(morningAction(read(at(8)), at(8, 1)), undefined)
  assert.equal(morningAction(snapshot(read(at(8))), at(9)), undefined)
  assert.equal(morningAction(read(at(8)), at(8, 0, 17)), 'showMorning')
  assert.equal(morningAction(update(base, { type: 'closeMorning' }, at(8)), at(9)), 'showMorning')
})

test('优先任务，安静、隐藏和关闭简报时不打扰，提示音可单独关闭', () => {
  const base = initial()
  for (const value of [
    { quiet: true },
    { morning: false },
    { visible: false },
    { alerts: [{ task: true }] },
  ]) {
    const state = { ...base, ...value }
    assert.equal(show(state, at(9)), state)
  }
  const muted = { ...base, sound: false }
  assert.equal(newCue(muted, show(muted, at(9))), undefined)
  const tip = show(base, at(9))
  for (const [type, value] of [
    ['quiet', true],
    ['visible', false],
    ['morning', false],
  ]) {
    assert.equal(update(tip, { type, value }).morningUntil, undefined)
  }
})

test('设置可选 05:00 至 11:59，以本地时钟为准', () => {
  const base = initial()
  for (const value of ['04:59', '08:60', '12:00', '7:20', null, 42])
    assert.equal(update(base, { type: 'morningTime', value }), base)
  const later = update(base, { type: 'morningTime', value: '09:25' })
  assert.equal(morningAction(later, at(9, 24)), undefined)
  assert.equal(morningAction(later, at(9, 25)), 'showMorning')
})

test('待办包含逾期与未定时，按时刻排序，跳过已完成和未来任务', () => {
  const tasks = [
    { due: 0 },
    { due: at(8), done: true },
    { due: at(23, 59) },
    { due: at(0, 0, 17) },
    { due: at(12, 0, 15) },
  ]
  assert.deepEqual(todaysTasks(tasks, at(9)), [tasks[4], tasks[2], tasks[0]])
})

test('取截至当天最新一期，不混合招聘与资讯，也不改变未读状态', () => {
  const mail = [
    { kind: 'jobs', date: '2026-12-11' },
    { kind: 'news', date: '2026-12-17' },
    { kind: 'jobs', date: '2026-12-14' },
    { kind: 'news', date: '2026-12-15' },
  ]
  assert.equal(latestReport(mail, 'jobs', '2026-12-16'), mail[2])
  assert.equal(latestReport(mail, 'news', '2026-12-16'), mail[3])
  assert.equal(latestReport(mail, 'news', '2026-12-13'), undefined)
})

const daily = {
  time: ['2026-12-16'],
  weather_code: [71],
  temperature_2m_max: [1.1],
  temperature_2m_min: [-6.2],
  precipitation_probability_max: [0],
}
const start = Date.parse('2026-12-16T09:00:00+08:00')
test('预报合并并发请求，离线只用北京当天缓存，不跨日展示旧天气', async () => {
  let now = start,
    calls = 0
  const load = weatherService(
    async (url, options) => {
      const { hostname, searchParams } = new URL(url)
      assert.equal(hostname, 'api.open-meteo.com')
      assert.equal(searchParams.get('latitude'), '39.9042')
      assert.equal(searchParams.get('longitude'), '116.4074')
      assert.equal(searchParams.get('timezone'), 'Asia/Shanghai')
      assert.equal(options.credentials, 'omit')
      if (++calls > 1) throw new Error('offline')
      return { ok: true, json: async () => ({ daily }) }
    },
    () => now,
  )
  const [one, two] = await Promise.all([load(), load()])
  assert.equal(one, two)
  assert.equal(one.condition, '小雪')
  assert.equal(one.chance, 0)
  now += 300000
  assert.equal(await load(), one)
  assert.equal(calls, 1)
  now += 3600000
  assert.equal((await load()).stale, true)
  now += 86400000
  assert.equal(await load(), null)
})
test('异常预报和过期数据不伪装成当天结果，网络恢复后可重试', async () => {
  assert.throws(() => parseWeather({ ...daily, temperature_2m_min: [null] }, start))
  assert.throws(() => parseWeather(daily, start + 86400000))
  assert.equal(
    parseWeather({ ...daily, precipitation_probability_max: [null] }, start).chance,
    null,
  )
  let ok = false
  const load = weatherService(
    async () => ({ ok, json: async () => ({ daily }) }),
    () => start,
  )
  assert.equal(await load(), null)
  ok = true
  assert.equal((await load()).low, -6)
})

test('日历查询中和会议气泡期间不标记晨报，腾出位置后再给满 90 秒', () => {
  const base = initial(),
    now = at(8)
  assert.equal(morningAction(base, now, true), undefined)
  assert.equal(morningAction(base, now + 91000, true), undefined)
  assert.equal(morningAction(base, now + 92000, false), 'showMorning')
  const tip = show(base, now + 92000)
  assert.equal(tip.morningUntil, now + 182000)
  assert.equal(morningAction(tip, now + 115000, true), 'pauseMorning')
  const paused = update(tip, { type: 'pauseMorning' }, now + 115000)
  assert.equal(snapshot(paused).morningRemaining, undefined)
  assert.equal(morningAction(paused, now + 300000, true), undefined)
  assert.equal(morningAction(paused, now + 300000, false), 'resumeMorning')
  const resumed = update(paused, { type: 'resumeMorning' }, now + 300000)
  assert.equal(resumed.morningUntil, now + 367000)
  assert.equal(newCue(paused, resumed), undefined)
  assert.equal(morningAction(paused, at(12), true), 'closeMorning')
  assert.equal(update(paused, { type: 'closeMorning' }).morningRemaining, undefined)
})
