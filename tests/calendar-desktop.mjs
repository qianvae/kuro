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
  JSON.stringify({ ...initial(), weatherOutfit: false, sound: false, morning: false }),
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
    const cp = process.getBuiltinModule('child_process')
    const original = cp.execFile
    cp.execFile = (command, args, options, done) => {
      if (!command.endsWith('/KuroCalendar')) return original(command, args, options, done)
      const now = Date.now()
      globalThis.calendarMode = args[0]
      const events = [
        {
          key: 'private-calendar-id',
          title: '迭代计划会',
          start: now + 550000,
          end: now + 2400000,
          allDay: false,
        },
        { key: 'holiday', title: '纪念日', start: now - 1000, end: now + 86400000, allDay: true },
      ]
      return done(null, JSON.stringify({ status: 'ready', events }))
    }
  })
  await toggle.click()
  await pet.getByText(/迭代计划会/).waitFor()
  assert.equal(await app.evaluate(() => globalThis.calendarMode), '--request')
  assert.equal(await pet.evaluate(() => window.kuro.read().agenda), undefined)
  assert.ok(
    !JSON.stringify(await home.evaluate(() => window.kuro.read())).includes('private-calendar-id'),
  )
  await pet.getByRole('button', { name: '5 分钟后' }).click()
  await home.waitForFunction(() => !window.kuro.read().alerts.length)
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
  console.log('Calendar desktop passed')
} finally {
  await app.close()
}
