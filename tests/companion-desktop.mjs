// 仅给临时 Electron 主进程提供模拟的闲置秒数，既不用等五分钟，也不操作 Mac 的电源设置。
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initial } from '../desktop/state.mjs'

const profile = mkdtempSync(join(tmpdir(), 'kuro-companion-'))
const file = join(profile, 'companion.json')
const legacy = { ...initial(), sound: false, morning: false, dailyOutfit: false }
delete legacy.napMinutes
writeFileSync(file, JSON.stringify(legacy))
const app = await electron.launch({
  executablePath: process.argv[2],
  args: [...(process.argv[2] ? [] : ['.']), '--user-data-dir=' + profile],
  timeout: 18000,
})
try {
  await app.firstWindow()
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 5000 })
  const pages = app.windows()
  const home = pages.find((w) => !w.url().includes('#pet'))
  const pet = pages.find((w) => w.url().includes('#pet'))
  for (const page of pages) page.setDefaultTimeout(7000)
  const button = (name) => home.getByRole('button', { name, exact: true })
  const idle = (seconds) =>
    app.evaluate(({ powerMonitor }, value) => {
      Object.defineProperty(powerMonitor, 'getSystemIdleTime', {
        configurable: true,
        value: () => value,
      })
    }, seconds)
  const pose = (name) =>
    Promise.all(pages.map((page) => page.locator('.puppy.' + name + ' canvas').waitFor()))
  const capture = (name) =>
    home.locator('.puppy').screenshot({ path: join(profile, name + '.png') })
  await idle(0)
  await pose('idle')
  await idle(292)
  await pose('drowsy')
  await home.waitForTimeout(1430)
  await capture('yawn')
  await home.waitForTimeout(4700)
  await capture('drowsy')
  await idle(300)
  await pose('sleep')
  await home.waitForTimeout(1640)
  await capture('nap')
  await button('叫醒').waitFor()
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify(legacy))
  await idle(0)
  await pose('idle')
  await home.waitForTimeout(1250)
  await capture('awake')

  // 自动小睡不应改变提醒队列。到期时两个窗口都能唤醒，关闭气泡后可继续休息。
  await idle(320)
  await pose('sleep')
  await home.evaluate(() =>
    window.kuro.action({
      type: 'add',
      id: 'nap-check',
      value: { title: '喝水测试', due: Date.now() + 500 },
    }),
  )
  await pet.getByText('喝水测试').waitFor()
  await pose('notice')
  await pet.getByRole('button', { name: '已完成' }).click()
  await pose('sleep')
  await idle(0)
  await pose('idle')

  // 键鼠恢复活动不能打断手动指定的休息。
  await button('睡觉').click()
  await pose('sleep')
  await idle(400)
  await home.waitForTimeout(1250)
  await idle(0)
  await home.waitForTimeout(1250)
  await pose('sleep')
  await button('叫醒').click()
  await pose('idle')
  await button('玩球').click()
  await idle(350)
  await home.waitForTimeout(1250)
  await pose('play')
  await idle(0)
  await button('收球').click()
  await pose('idle')
  await button('设置').click()
  const choice = home.getByLabel('自动入睡')
  assert.equal(await choice.inputValue(), '5')
  await choice.selectOption('10')
  await idle(305)
  await pet.waitForTimeout(1250)
  await pet.locator('.puppy.idle').waitFor()
  await idle(600)
  await pet.locator('.puppy.sleep').waitFor()
  await choice.selectOption('0')
  await pet.locator('.puppy.idle').waitFor()
  await pet.waitForTimeout(1250)
  assert.equal(await pet.evaluate(() => window.kuro.read().naturalRest), undefined)
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(saved.napMinutes, 0)
  assert.equal('naturalRest' in saved, false)
  assert.equal('activity' in saved, false)
  assert.equal(saved.tasks[0].done, true)
  console.log('Natural companion passed', profile)
} finally {
  await app.close()
}
