// 测试进程内截住日历工具调用，不触碰真实日历或系统授权框。
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initial } from '../desktop/state.mjs'
if (process.platform !== 'darwin') process.exit(0)
const profile = mkdtempSync(join(tmpdir(), 'kuro-agenda-'))
const file = join(profile, 'companion.json')
writeFileSync(
  file,
  JSON.stringify({
    ...initial(),
    weatherOutfit: false,
    sound: false,
    morning: false,
    alerts: [{ id: 'water', title: '测试喝水', task: false }],
  }),
)
const app = await electron.launch({
  executablePath: process.argv[2],
  args: [...(process.argv[2] ? [] : ['.']), '--user-data-dir=' + profile],
  timeout: 18000,
})
try {
  await app.firstWindow()
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 5000 })
  const home = app.windows().find((w) => !w.url().includes('#pet'))
  const pet = app.windows().find((w) => w.url().includes('#pet'))
  for (const w of [home, pet]) w.setDefaultTimeout(6000)
  const settings = home.getByRole('button', { name: '设置', exact: true })
  const toggle = home.getByRole('switch', { name: 'Mac 日历' })
  await settings.click()
  assert.equal(await toggle.isChecked(), false)
  await app.evaluate(() => {
    // 固定主进程时间，把日历查询和晨报触发放到同一个时间窗口内。
    const date = new Date()
    date.setHours(8, 0, 0, 0)
    globalThis.testClock = date.getTime()
    Date.now = () => globalThis.testClock
    globalThis.modes = []
    globalThis.start = Date.now() + 550000
    const cp = process.getBuiltinModule('child_process')
    const original = cp.execFile
    cp.execFile = (command, args, options, done) => {
      if (!command.endsWith('/KuroCalendar')) return original(command, args, options, done)
      const now = Date.now()
      globalThis.modes.push(args[0])
      if (globalThis.delayMode === args[0]) {
        globalThis.delayed = done
        globalThis.querySignal = options.signal
        return
      }
      if (args[0] === '--request') return done(null, JSON.stringify({ status: 'ready' }))
      const events = [
        {
          key: 'private-calendar-id',
          title: '迭代计划会',
          start: globalThis.start,
          end: now + 2400000,
          allDay: false,
        },
        { key: 'holiday', title: '纪念日', start: now - 1000, end: now + 86400000, allDay: true },
      ]
      if (globalThis.extraMeetings) events.push(...globalThis.extraMeetings)
      return done(null, JSON.stringify({ status: 'ready', events }))
    }
  })
  await toggle.click()
  await pet.getByText(/迭代计划会/).waitFor()
  assert.deepEqual(await app.evaluate(() => globalThis.modes), ['--request', '--read'])
  const read = () => home.evaluate(() => window.kuro.read())
  assert.deepEqual(
    (await read()).alerts.map((a) => a.title),
    ['迭代计划会', '测试喝水'],
  )
  assert.equal((await read()).calendarCue, 1)
  await home.evaluate(() => window.kuro.action({ type: 'dismiss', id: 'water' }))
  await home.evaluate(() => window.kuro.action({ type: 'morning', value: true }))
  await home.waitForTimeout(1250)
  assert.equal((await read()).morningDay, undefined)
  // 模拟休眠后同一会议仍存在。等待新结果时不能展示旧会议或抢先发晨报。
  await app.evaluate(({ powerMonitor }) => {
    globalThis.delayMode = '--read'
    powerMonitor.emit('suspend')
    globalThis.testClock += 92000
    powerMonitor.emit('resume')
  })
  await home.waitForTimeout(1100)
  const loading = await read()
  assert.equal(loading.calendarStatus, 'loading')
  assert.equal(loading.alerts.length, 0)
  assert.equal(loading.morningDay, undefined)
  await app.evaluate(() => {
    globalThis.delayMode = ''
    globalThis.delayed(
      null,
      JSON.stringify({
        status: 'ready',
        events: [
          {
            key: 'private-calendar-id',
            title: '迭代计划会',
            start: globalThis.start,
            end: globalThis.start + 60000,
            allDay: false,
          },
          {
            key: 'holiday',
            title: '纪念日',
            start: Date.now() - 1000,
            end: Date.now() + 86400000,
            allDay: true,
          },
        ],
      }),
    )
  })
  await pet.getByText(/迭代计划会/).waitFor()
  assert.equal((await read()).calendarCue, 1)
  assert.equal(await pet.evaluate(() => window.kuro.read().agenda), undefined)
  assert.ok(
    !JSON.stringify(await home.evaluate(() => window.kuro.read())).includes('private-calendar-id'),
  )
  await pet.getByRole('button', { name: '5 分钟后' }).click()
  await home.waitForFunction(() => !window.kuro.read().alerts.length)
  await pet.getByRole('button', { name: '查看简报' }).waitFor()
  assert.equal((await read()).morningUntil, await app.evaluate(() => Date.now() + 90000))
  const disk = readFileSync(file, 'utf8')
  assert.equal(JSON.parse(disk).calendarEnabled, true)
  assert.doesNotMatch(disk, /迭代计划会|纪念日|private-calendar-id|agenda/)
  await home.evaluate(() => window.kuro.page('morning'))
  await home.getByText('纪念日', { exact: true }).waitFor()
  await home.getByText('全天', { exact: true }).waitFor()
  await home.getByRole('button', { name: '回到小窝' }).click()
  await settings.click()
  await toggle.click()
  await home.waitForFunction(() => window.kuro.read().calendarStatus === 'off')
  assert.equal(await home.evaluate(() => window.kuro.read().agenda), undefined)
  // 授权弹窗未返回时关闭。即便模拟工具在中止后仍返回成功，也不能继续 --read。
  await app.evaluate(() => {
    globalThis.delayMode = '--request'
    globalThis.modes = []
  })
  await toggle.click()
  await home.waitForFunction(() => window.kuro.read().calendarStatus === 'loading')
  await toggle.click()
  await home.waitForFunction(() => window.kuro.read().calendarStatus === 'off')
  assert.ok(await app.evaluate(() => globalThis.querySignal.aborted))
  await app.evaluate(() => globalThis.delayed(null, JSON.stringify({ status: 'ready' })))
  assert.deepEqual(await app.evaluate(() => globalThis.modes), ['--request'])
  // 两个窗口均隐藏，用系统通知兜底。只拦截测试进程，真实通知中心不会收到测试消息。
  await app.evaluate(({ BrowserWindow, Notification }) => {
    globalThis.testClock += 86400000
    globalThis.start = Date.now() + 550000
    globalThis.delayMode = ''
    globalThis.notices = []
    globalThis.closed = 0
    // 先取消同时间的其中一场，再取消原来最早的会议，分别验证场次和时间更新。
    globalThis.extraMeetings = ['A', 'B'].map((key) => ({
      key,
      title: '临时会议' + key,
      start: Date.now() + 3 * 60000,
      end: Date.now() + 1800000,
      allDay: false,
    }))
    Notification.prototype.close = function () {
      globalThis.closed++
      this.emit('close')
    }
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      globalThis.notices.push({ body: this.body, silent: this.silent })
    }
    BrowserWindow.getAllWindows().forEach((w) => w.hide())
  })
  await home.evaluate(() => {
    window.kuro.action({ type: 'visible', value: false })
    window.kuro.action({ type: 'calendarEnabled', value: true })
  })
  await home.waitForTimeout(1250)
  const notices = await app.evaluate(() => globalThis.notices)
  assert.equal(notices.length, 1)
  assert.equal(notices[0].silent, true)
  assert.match(notices[0].body, /3 场/)
  const originalCue = (await read()).calendarCue
  for (const remaining of [1, 0]) {
    await app.evaluate(() => {
      globalThis.extraMeetings.pop()
      globalThis.testClock += 61000
    })
    await home.waitForFunction(
      (count) => window.kuro.read().alerts[0]?.others?.length === count,
      remaining,
      { polling: 150 },
    )
    const { notices, closed } = await app.evaluate(() => ({
      notices: globalThis.notices,
      closed: globalThis.closed,
    }))
    assert.equal(closed, 2 - remaining)
    assert.equal(notices.length, 3 - remaining)
    assert.ok(notices.every((n) => n.silent && !/迭代计划会|临时会议/.test(n.body)))
    const summary = notices.at(-1).body
    if (remaining) assert.match(summary, /2 场/)
    else {
      assert.doesNotMatch(summary, /2 场|3 场/)
      const expected = new Date((await read()).alerts[0].calendarStart).toLocaleTimeString(
        'zh-CN',
        { hour: '2-digit', minute: '2-digit', hour12: false },
      )
      assert.ok(summary.includes(expected))
      assert.ok(!notices[0].body.includes(expected))
    }
    assert.equal((await read()).calendarCue, originalCue)
  }
  // 再刷新一次相同的会议，不能把同一条系统通知反复弹出。
  await app.evaluate(() => {
    globalThis.testClock += 61000
  })
  await home.waitForTimeout(1300)
  assert.equal(await app.evaluate(() => globalThis.notices.length), 3)
  assert.equal((await read()).morningUntil, undefined)
  await home.evaluate(() => window.kuro.action({ type: 'visible', value: true }))
  await pet.getByRole('button', { name: '看日程' }).click()
  assert.equal(await app.evaluate(() => globalThis.closed), 3)
  await home.getByRole('button', { name: '回到小窝' }).waitFor()
  await home.waitForTimeout(1300)
  assert.equal((await read()).morningUntil, undefined)
  assert.equal(
    (await read()).morningDay,
    await app.evaluate(() => {
      const date = new Date(Date.now())
      return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map((v) => String(v).padStart(2, '0'))
        .join('-')
    }),
  )
  console.log('Calendar desktop passed')
} finally {
  await app.close()
}
