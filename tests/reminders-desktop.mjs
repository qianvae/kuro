// 用独立档案做两次冷启动。只有测试进程使用模拟时间，不修改 Mac 的系统时钟或用户提醒。
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { initial } from '../desktop/state.mjs'

const profile = mkdtempSync(join(tmpdir(), 'kuro-reminders-'))
writeFileSync(join(profile, 'companion.json'), JSON.stringify({ ...initial(), morning: false }))
const title = '放松一下肩颈'
const edited = '做三次深呼吸'
let saved
async function launch(run) {
  const app = await electron.launch({
    executablePath: process.argv[2],
    args: [...(process.argv[2] ? [] : ['.']), '--user-data-dir=' + profile],
    timeout: 18000,
  })
  try {
    await app.firstWindow()
    if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 5000 })
    const pages = app.windows()
    for (const page of pages) {
      page.setDefaultTimeout(6000)
      await page.locator('.puppy').waitFor()
    }
    const home = pages.find((w) => !w.url().includes('#pet'))
    const pet = pages.find((w) => w.url().includes('#pet'))
    const button = (name) => home.getByRole('button', { name, exact: true })
    await button('提醒').click()
    await run({ app, home, pet, button })
  } finally {
    await app.close()
  }
}
await launch(async ({ home, button, pet }) => {
  assert.equal(await home.getByRole('switch').count(), 3)
  await button('添加提醒').click()
  await home.waitForFunction(() => document.activeElement.id === 'reminder-title')
  await home.getByLabel('提醒内容').fill('   ')
  assert.ok(await button('保存提醒').isDisabled())
  await home.keyboard.press('Escape')
  await home.getByRole('dialog').waitFor({ state: 'hidden' })
  await button('添加提醒').click()
  await home.getByLabel('提醒内容').fill(title)
  const input = home.getByLabel('提醒间隔')
  for (const invalid of ['0', '1.5', '1441']) {
    await input.fill(invalid)
    assert.ok(await button('保存提醒').isDisabled())
  }
  await button('60 分钟').click()
  assert.equal(await input.inputValue(), '60')
  await input.fill('37')
  assert.equal(await home.locator('.samples [aria-pressed=true]').count(), 0)
  await home
    .getByRole('dialog')
    .screenshot({ path: join(profile, 'editor.png'), animations: 'disabled' })
  const before = Date.now()
  await button('保存提醒').click()
  await home.getByRole('switch', { name: title, checked: true }).waitFor()
  await pet.waitForFunction(() => window.kuro.read().reminders.length === 4)
  saved = await pet.evaluate(() => window.kuro.read().reminders.find((r) => r.custom))
  assert.equal(saved.title, title)
  assert.ok(saved.next >= before + 37 * 60000 && saved.next <= Date.now() + 37 * 60000)
  assert.equal(await home.getByLabel(title + '间隔').inputValue(), '37')
  await home.screenshot({ path: join(profile, 'list.png') })
})
await launch(async ({ home, button, pet, app }) => {
  // 再启动后检查到期时间没有重置，再让主进程的下一次检查发现已经到期。
  const current = () => home.evaluate(() => window.kuro.read().reminders.find((r) => r.custom))
  assert.deepEqual(await current(), saved)
  await app.evaluate((_, due) => {
    Date.now = () => due
  }, saved.next)
  for (const page of [home, pet]) await page.locator('aside').getByText(title).waitFor()
  await pet.getByRole('button', { name: '10 分钟后' }).click()
  await home.locator('aside').waitFor({ state: 'hidden' })
  assert.equal((await current()).next, saved.next + 600000)
  await button('编辑' + title).click()
  await home.getByLabel('提醒内容').fill(edited)
  await button('保存提醒').click()
  const toggle = home.getByRole('switch', { name: edited })
  await toggle.waitFor()
  assert.equal((await current()).next, saved.next + 600000)
  await toggle.click()
  await home.getByRole('switch', { name: edited, checked: false }).waitFor()
  await home.getByLabel(edited + '间隔').selectOption('custom')
  await home.getByLabel('提醒间隔').fill('8')
  await button('保存提醒').click()
  await home.waitForFunction(() => window.kuro.read().reminders.some((r) => r.minutes === 8))
  assert.equal((await current()).next, 0)
  await toggle.click()
  await home.getByRole('switch', { name: edited, checked: true }).waitFor()
  const next = (await current()).next
  assert.equal(next, saved.next + 8 * 60000)
  await app.evaluate((_, due) => {
    Date.now = () => due
  }, next)
  await pet.locator('aside').getByText(edited).waitFor()
  await button('编辑' + edited).click()
  await button('删除提醒').click()
  await button('取消').click()
  await button('删除提醒').click()
  await button('确认删除').click()
  await pet.locator('aside').waitFor({ state: 'hidden' })
  await toggle.waitFor({ state: 'hidden' })
  assert.equal(await home.getByRole('switch').count(), 3)
  assert.equal(await current(), undefined)
})
console.log('Reminders desktop passed', profile)
