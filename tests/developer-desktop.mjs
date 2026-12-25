// 只替换测试实例的目录选择器。项目读取、文件变化、跨窗口信号和 3D 庆祝都走真实路径。
import { _electron as electron } from 'playwright-core'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { initial } from '../desktop/state.mjs'
import { fixture } from './git-fixture.mjs'

const { dir, repo, git } = fixture()
const second = fixture('Meadow')
const file = join(dir, 'companion.json')
writeFileSync(
  file,
  JSON.stringify({ ...initial(), weatherOutfit: false, sound: false, morning: false }),
)
git('commit', '--allow-empty', '-qm', '初始化小窝')
second.git('commit', '--allow-empty', '-qm', '支持自定义提醒')
writeFileSync(join(second.repo, 'demo.md'), '# Demo')
const app = await electron.launch({
  executablePath: process.argv[2],
  args: [...(process.argv[2] ? [] : ['.']), '--user-data-dir=' + dir],
  // 开发页挂载时会自动检测联动。测试实例只允许访问自己的临时配置目录。
  env: { ...process.env, CODEX_HOME: join(dir, 'mock-codex') },
  timeout: 18000,
})
try {
  await app.firstWindow()
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 5000 })
  const home = app.windows().find((w) => !w.url().includes('#pet'))
  const pet = app.windows().find((w) => w.url().includes('#pet'))
  for (const w of [home, pet]) w.setDefaultTimeout(7000)
  const click = (name) => home.getByRole('button', { name, exact: true }).click()
  const toggle = home.getByRole('switch', { name: '开发者模式' })
  const choose = (path) =>
    app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, path)
  await click('开发')
  await home.screenshot({ path: join(dir, 'empty.png') })
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await home.evaluate(() => window.kuro.action({ type: 'developer', value: true }))
  assert.equal(await home.evaluate(() => window.kuro.read().developer), false)
  await toggle.click()
  await choose(dir)
  await click('添加项目')
  await home.getByText(/无法添加/).waitFor()
  await choose(repo)
  await click('添加项目')
  await home.getByText('初始化小窝').waitFor()
  await click('添加项目')
  await home.getByText('这个项目已经添加过了').waitFor()
  assert.equal(await pet.evaluate(() => window.kuro.read().projects), undefined)
  assert.ok((await home.evaluate((path) => window.kuro.project('inspect', path), dir)).error)
  assert.ok((await pet.evaluate(() => window.kuro.project('enable', false))).error)
  await pet.locator('.puppy.idle').waitFor()
  git('commit', '--allow-empty', '-qm', '新增每日换装')
  await pet.locator('.puppy.commit .commit-stars').waitFor()
  await pet.screenshot({ path: join(dir, 'cheer.png'), omitBackground: true })
  await home.getByText('新增每日换装').waitFor()
  await click('最近提交 Shiba Studio')
  await home.getByText('初始化小窝').waitFor()
  await choose(second.repo)
  await click('添加项目')
  await home.getByText('1 个文件有改动').waitFor()
  await home.mouse.move(10, 90)
  await home.screenshot({ path: join(dir, 'projects.png') })
  await (await app.browserWindow(home)).evaluate((win) => win.setSize(790, 628))
  await home.waitForFunction(() => innerWidth === 790)
  assert.ok(await home.evaluate(() => document.querySelector('.panel').scrollWidth <= innerWidth))
  // 安静模式仍更新状态，但不会发出新的庆祝信号。
  await pet.locator('.puppy.idle').waitFor()
  await pet.evaluate(() => {
    window.gitCheers = 0
    window.kuro.onGitCommit(() => window.gitCheers++)
  })
  await home.evaluate(() => window.kuro.action({ type: 'quiet', value: true }))
  await pet.locator('.puppy.sleep').waitFor()
  second.git('commit', '--allow-empty', '-qm', '安静测试')
  await home.getByText('安静测试').waitFor()
  assert.equal(await pet.evaluate(() => window.gitCheers), 0)
  await toggle.click()
  await home.getByText('已暂停监控').first().waitFor()
  await home.reload()
  await click('开发')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.click()
  await home.getByText('新增每日换装').waitFor()
  await home.getByRole('button', { name: '移除 Shiba Studio' }).first().click()
  await click('确认移除')
  await home.getByText('新增每日换装').waitFor({ state: 'hidden' })
  assert.ok(existsSync(join(repo, '.git')))
  const saved = readFileSync(file, 'utf8')
  assert.equal(JSON.parse(saved).projects.length, 1)
  assert.ok(!saved.includes('新增每日换装'))
  console.log('Developer desktop passed')
} finally {
  await app.close()
}
