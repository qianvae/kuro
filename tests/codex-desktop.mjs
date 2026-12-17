// 独立的 CODEX_HOME 和 Kuro 档案。这里用真实桥脚本注入样例，验证窗口、声音和配置；不会启动模型。
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { initial } from '../desktop/state.mjs'
import { codexSetup } from '../desktop/codex.mjs'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kuro-codex-')))
const homeDir = join(dir, 'config')
const setup = codexSetup(dir, homeDir)
const file = join(dir, 'companion.json')
writeFileSync(file, JSON.stringify({ ...initial(), developer: true, morning: false, volume: 15 }))
const app = await electron.launch({
  executablePath: process.argv[2],
  args: [...(process.argv[2] ? [] : ['.']), '--user-data-dir=' + dir],
  env: { ...process.env, CODEX_HOME: homeDir },
  timeout: 18000,
})
const send = (turn, name = 'Stop', project = 'Kuro Demo') =>
  new Promise((resolve, reject) => {
    const child = execFile(
      '/usr/bin/python3',
      ['-I', '-S', name === 'Stop' ? setup.script : setup.activity],
      (err, stdout) => (err ? reject(err) : resolve(stdout)),
    )
    child.stdin.end(
      JSON.stringify({
        hook_event_name: name,
        session_id: 'not-forwarded',
        turn_id: turn,
        cwd: '/private/' + project,
        last_assistant_message: 'secret-content',
      }),
    )
  })
try {
  await app.firstWindow()
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 5000 })
  const home = app.windows().find((w) => !w.url().includes('#pet'))
  const pet = app.windows().find((w) => w.url().includes('#pet'))
  for (const w of [home, pet]) w.setDefaultTimeout(6000)
  const click = (w, name) => w.getByRole('button', { name, exact: true }).click()
  await app.evaluate(({ BrowserWindow }) => {
    globalThis.audioCount = 0
    for (const win of BrowserWindow.getAllWindows())
      win.webContents.on('audio-state-changed', ({ audible }) => {
        if (audible) globalThis.audioCount++
      })
  })
  await click(home, '开发')
  await click(home, '启用联动')
  await home.getByText('本地通道可用').waitFor()
  assert.ok(setup.installed())
  await click(home, '检测连接')
  await home.getByText('本地收发正常。').waitFor()
  await click(home, '测试提醒')
  await pet.getByText('Codex 测试提醒').waitFor()
  await home.getByText('本地通道可用').waitFor()
  await click(pet, '知道了')
  await home.waitForTimeout(1600)
  assert.equal(await app.evaluate(() => globalThis.audioCount), 1)
  await send('one', 'UserPromptSubmit')
  await home.getByText('正在执行').waitFor()
  await pet.locator('.puppy.typing canvas').waitFor()
  await home.waitForTimeout(1400)
  await pet.locator('.puppy').screenshot({ path: join(dir, 'typing.png'), omitBackground: true })
  assert.equal(await app.evaluate(() => globalThis.audioCount), 1)
  await home.waitForTimeout(165)
  await pet.screenshot({ path: join(dir, 'stroke.png'), omitBackground: true })
  await send('one')
  await pet.getByText('Codex 有新回复啦').waitFor()
  await pet.getByText('Kuro Demo').waitFor()
  await home.getByText('已收到 Codex 事件').waitFor()
  await pet.locator('.puppy.reply').waitFor()
  await home.waitForTimeout(1510)
  await pet.screenshot({ path: join(dir, 'codex.png'), omitBackground: true })
  await home.screenshot({ path: join(dir, 'panel.png') })
  await click(pet, '知道了')
  await send('one')
  assert.equal(await pet.evaluate(() => window.kuro.read().codexTip), undefined)
  await send('three', 'UserPromptSubmit', 'Maple')
  await send('four', 'UserPromptSubmit', 'Meadow')
  await send('four', 'PermissionRequest', 'Meadow')
  await pet.getByText('请检查 Codex 授权请求').waitFor({ timeout: 8500 })
  await home.getByText('等待确认').waitFor()
  await pet.locator('.puppy.question canvas').waitFor()
  await home.waitForTimeout(1250)
  await pet.screenshot({ path: join(dir, 'waiting.png'), omitBackground: true })
  await home.screenshot({ path: join(dir, 'tasks.png') })
  assert.equal(await app.evaluate(() => globalThis.audioCount), 3)
  // 收起气泡不会替用户审批，只有 Codex 报告后续进展才恢复打字。
  await click(pet, '知道了')
  await pet.getByText('请检查 Codex 授权请求').waitFor({ state: 'hidden' })
  await home.getByText('等待确认').waitFor()
  await pet
    .locator('.puppy.question')
    .screenshot({ path: join(dir, 'question.png'), omitBackground: true })
  await send('four', 'PostToolUse')
  await pet.locator('.puppy.typing canvas').waitFor()
  await send('four', 'Interrupt')
  await send('three', 'Interrupt')
  await home.getByText('正在执行').waitFor({ state: 'hidden' })
  await pet.locator('.puppy.idle').waitFor()
  await home.evaluate(() => window.kuro.action({ type: 'quiet', value: true }))
  await pet.waitForFunction(() => window.kuro.read().quiet)
  await send('two', 'UserPromptSubmit')
  await pet.locator('.puppy.sleep').waitFor()
  await send('two')
  assert.equal(await pet.evaluate(() => window.kuro.read().codexTip), undefined)
  assert.equal(await app.evaluate(() => globalThis.audioCount), 3)
  const toggle = home.getByRole('switch', { name: '开发者模式' })
  await toggle.click()
  await home.getByText('Codex 联动').waitFor({ state: 'hidden' })
  assert.equal(existsSync(setup.socket), false)
  assert.ok(setup.installed())
  await toggle.click()
  await home.getByText('本地通道可用').waitFor()
  await click(home, '解除联动')
  await home.getByText('未启用').waitFor()
  assert.equal(setup.installed(), false)
  assert.equal(existsSync(setup.socket), false)
  assert.doesNotMatch(
    readFileSync(file, 'utf8'),
    /secret-content|not-forwarded|Kuro Demo|codexTip|lastStop/,
  )
  console.log('Codex desktop passed', dir)
} finally {
  await app.close()
}
