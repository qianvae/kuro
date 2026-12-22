// 只改变两个测试窗口的日期，不改 Mac 系统时间或用户档案。主进程仍按真实时间调度提醒。
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { initial } from '../desktop/state.mjs'

const profile = mkdtempSync(join(tmpdir(), 'kuro-outfit-'))
const legacy = {
  ...initial(),
  weatherOutfit: false,
  festiveOutfit: false,
  sound: false,
  quiet: true,
  morning: false,
}
delete legacy.dailyOutfit
writeFileSync(join(profile, 'companion.json'), JSON.stringify(legacy))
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
  const pages = [home, pet]
  for (const w of pages) w.setDefaultTimeout(6000)
  await home.evaluate(() => window.kuro.action({ type: 'activity', value: 'idle' }))
  await Promise.all(pages.map((w) => w.locator('.puppy.idle canvas').waitFor()))
  const canvas = home.locator('.puppy canvas')
  const check = (name) =>
    Promise.all(pages.map((w) => w.locator('canvas[data-outfit="' + name + '"]').waitFor()))
  const clock = (date) => Promise.all(pages.map((w) => w.clock.setFixedTime(date)))
  // 周一到周日。周日深夜到下一周周一横跨了本地午夜。
  const week = [
    '画家条纹衫',
    '小芽格子衫',
    '柠檬小雨衣',
    '雪花毛衣',
    '棒球外套',
    '草莓格子衫',
    '雏菊泡泡袖',
  ]
  for (const [i, name] of week.entries()) {
    await clock(new Date(2026, 11, 14 + i, 23, 59, 59))
    await check(name)
    await canvas.screenshot({ path: join(profile, i + '.png') })
  }
  await clock(new Date(2026, 11, 21))
  await check(week[0])
  await home.getByRole('button', { name: '设置', exact: true }).click()
  const toggle = home.getByRole('switch', { name: '每日换装' })
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await toggle.click()
  await pet.locator('canvas[data-outfit="红项圈"]').waitFor()
  await home.reload()
  await check('红项圈')
  await home.getByRole('button', { name: '设置', exact: true }).click()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.click()
  await home.getByRole('button', { name: '小窝', exact: true }).click()
  await check(week[0])
  // 测试档关闭网络穿搭，先校验周轮换，再给两个绘图窗口同时注入相同的预报。
  await home.getByRole('button', { name: '设置', exact: true }).click()
  await home.getByRole('switch', { name: '节日限定' }).click()
  await home.getByLabel('生日月份').selectOption('12')
  await home.getByLabel('生日日期').selectOption('21')
  await home.getByRole('button', { name: '小窝', exact: true }).click()
  await check('生日派对装')
  await canvas.screenshot({ path: join(profile, 'birthday.png') })
  for (const [d, name, id] of [
    [new Date(2026, 11, 25), '驯鹿雪花衫', 'deer'],
    [new Date(2026, 1, 17), '如意唐装', 'spring'],
  ]) {
    await clock(d)
    await check(name)
    await canvas.screenshot({ path: join(profile, id + '.png') })
  }
  await clock(new Date(2026, 11, 16))
  const state = await home.evaluate(() => window.kuro.read())
  for (const [condition, high, name, id] of [
    ['小雪', 3, '暖绒围巾', 'scarf'],
    ['晴', 33, '海盐冰沙衫', 'summer'],
    ['大雨', 26, '柠檬小雨衣', 'rain'],
  ]) {
    await app.evaluate(
      ({ BrowserWindow }, value) => {
        for (const win of BrowserWindow.getAllWindows()) win.webContents.send('state', value)
      },
      { ...state, weatherOutfit: true, outfitForecast: { condition, high } },
    )
    await check(name)
    await canvas.screenshot({ path: join(profile, id + '.png') })
  }
  console.log('Daily outfits passed', profile)
} finally {
  await app.close()
}
