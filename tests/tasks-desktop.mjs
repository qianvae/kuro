// 临时档案里模拟旧版任务，在小窝和桌宠之间交叉操作，再冷启动核对落盘数据。
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { initial } from '../desktop/state.mjs'

const profile = mkdtempSync(join(tmpdir(), 'kuro-tasks-'))
const original = { id: 'old', title: '周五例会', due: Date.now() - 90000, fired: true, done: false }
writeFileSync(
  join(profile, 'companion.json'),
  JSON.stringify({
    ...initial(),
    sound: false,
    morning: false,
    tasks: [original],
    alerts: [{ id: original.id, title: original.title, task: true }],
  }),
)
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
      page.setDefaultTimeout(8000)
      await page.locator('.puppy').waitFor()
    }
    const home = pages.find((w) => !w.url().includes('#pet'))
    const pet = pages.find((w) => w.url().includes('#pet'))
    const button = (name) => home.getByRole('button', { name, exact: true })
    await run({ home, pet, button })
  } finally {
    await app.close()
  }
}
await launch(async ({ home, pet, button }) => {
  const input = home.getByLabel('任务内容')
  const time = home.getByLabel('提醒时间', { exact: true })
  const save = button('保存修改')
  const current = () => home.evaluate(() => window.kuro.read().tasks[0])
  await button('编辑周五例会').click()
  assert.equal(await input.inputValue(), original.title)
  assert.notEqual(await time.inputValue(), '')
  await input.fill('   ')
  assert.ok(await save.isDisabled())
  await input.press('Escape')
  await home.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.deepEqual(await current(), original)
  await home.getByText('周五例会', { exact: true }).and(home.locator('.edit-task span')).click()
  await input.fill('周五例会纪要')
  await save.click()
  await pet.locator('.alert').getByText('周五例会纪要').waitFor()
  assert.deepEqual(await current(), { ...original, title: '周五例会纪要' })
  await button('编辑周五例会纪要').click()
  await input.fill('整理纪要')
  await pet.getByRole('button', { name: '10 分钟后' }).click()
  await pet.locator('.alert').waitFor({ state: 'hidden' })
  const snoozed = (await current()).due
  assert.ok(snoozed > Date.now())
  await save.click()
  await button('编辑整理纪要').click()
  assert.equal((await current()).due, snoozed)
  await time.fill('2001-02-03T04:05')
  assert.ok(await save.isDisabled())
  await time.fill('2099-03-12T18:30')
  await home.getByRole('dialog').screenshot({ path: join(profile, 'edit.png') })
  await save.click()
  await button('查看任务').click()
  await button('编辑整理纪要').click()
  assert.equal(await time.inputValue(), '2099-03-12T18:30')
  await button('清空时间').click()
  assert.equal(await time.inputValue(), '')
  await button('恢复原时间').click()
  assert.equal(await time.inputValue(), '2099-03-12T18:30')
  await button('清空时间').click()
  await save.click()
  await home.locator('.edit-task time').waitFor({ state: 'detached' })
  assert.equal((await current()).due, 0)
  await button('编辑整理纪要').click()
  await input.fill('半小时后发送纪要')
  await button('识别时间').click()
  const before = Date.now()
  await input.press('Enter')
  await button('编辑发送纪要').waitFor()
  const changed = await current()
  assert.ok(changed.due >= before + 1800000 && changed.due <= Date.now() + 1800000)
  await home.getByRole('checkbox').click()
  await home.getByRole('checkbox', { checked: true }).waitFor()
  await button('编辑发送纪要').click()
  await input.fill('发送会议纪要')
  await time.fill('2099-04-05T12:30')
  await save.click()
  await button('编辑发送会议纪要').waitFor()
  await home.locator('.tasks').screenshot({ path: join(profile, 'tasks.png') })
})
await launch(async ({ home, button }) => {
  await button('任务').click()
  await home.getByRole('checkbox', { name: '发送会议纪要', checked: true }).waitFor()
  const tasks = await home.evaluate(() => window.kuro.read().tasks)
  assert.deepEqual(tasks, [
    { ...original, title: '发送会议纪要', due: new Date('2099-04-05T12:30').getTime(), done: true },
  ])
})
console.log('Task editing passed', profile)
