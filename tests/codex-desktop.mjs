// 独立的 CODEX_HOME 和 Kuro 档案。这里用真实桥脚本注入样例，验证窗口、声音和配置；不会启动模型。
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { desktopFixture } from './codex-fixture.mjs'
import { initial } from '../desktop/state.mjs'
import { codexSetup } from '../desktop/codex.mjs'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kuro-codex-')))
const homeDir = join(dir, 'config')
const setup = codexSetup(dir, homeDir)
const db = desktopFixture(homeDir)
db.thread('not-forwarded', 'Desk')
db.turn('not-forwarded', 'old', 'completed')
const file = join(dir, 'companion.json')
writeFileSync(
  file,
  JSON.stringify({
    ...initial(),
    weatherOutfit: false,
    developer: true,
    morning: false,
    volume: 15,
  }),
)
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
  const privacy = home.getByRole('switch', { name: 'Codex 隐私模式' })
  assert.equal(await privacy.isChecked(), true)
  await click(home, '启用联动')
  await home.getByText('本地通道可用').waitFor()
  assert.ok(setup.installed())
  await home.getByText('桌面端可用').waitFor()
  assert.equal(await home.locator('.codex-jobs li').count(), 0)
  await click(home, '检测连接')
  await home.getByText('Hook 本地收发正常。').waitFor()
  await click(home, '测试提醒')
  await pet.getByText('Codex 测试提醒').waitFor()
  await home.getByText('本地通道可用').waitFor()
  await click(pet, '知道了')
  await home.waitForTimeout(1600)
  assert.equal(await app.evaluate(() => globalThis.audioCount), 1)
  // 模拟用户离开五分钟。即使已经睡着，Codex 工作和回复依然优先。
  await app.evaluate(({ powerMonitor }) => {
    Object.defineProperty(powerMonitor, 'getSystemIdleTime', {
      configurable: true,
      value: () => 320,
    })
  })
  await pet.locator('.puppy.sleep').waitFor()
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
  // 默认连 IPC 快照都不包含项目名，用户明确关闭隐私模式后才展示当前任务详情。
  for (const page of [home, pet]) {
    const s = await page.evaluate(() => window.kuro.read())
    assert.doesNotMatch(JSON.stringify(s), /Kuro Demo/)
    assert.equal(s.codexTip.duration, undefined)
    assert.equal(s.codexTip.at, undefined)
    assert.ok(s.codexTip.serial > 0)
    assert.equal(s.lastStop, undefined)
    assert.equal(s.codexJobs?.[0]?.started, undefined)
  }
  await privacy.click()
  await pet.getByText('Kuro Demo').waitFor()
  await home.getByText('已收到 Codex 事件').waitFor()
  await pet.locator('.puppy.reply').waitFor()
  await home.waitForTimeout(1510)
  await pet.screenshot({ path: join(dir, 'codex.png'), omitBackground: true })
  await home.screenshot({ path: join(dir, 'panel.png') })
  await app.evaluate(({ powerMonitor }) => {
    Object.defineProperty(powerMonitor, 'getSystemIdleTime', { configurable: true, value: () => 0 })
  })
  await click(pet, '知道了')
  await send('one')
  assert.equal(await pet.evaluate(() => window.kuro.read().codexTip), undefined)
  await send('three', 'UserPromptSubmit', 'Maple')
  await send('four', 'UserPromptSubmit', 'Meadow')
  await send('four', 'PermissionRequest', 'Meadow')
  // 跨过旧版的 4 秒阈值和轮询间隔。没有工具结束事件，两个任务也只能保持工作。
  await home.waitForTimeout(5600)
  assert.equal(await home.locator('.codex-jobs li.running').count(), 2)
  assert.equal(await pet.evaluate(() => window.kuro.read().codexTip), undefined)
  assert.equal(await pet.locator('.puppy.question').count(), 0)
  await pet.locator('.puppy.typing canvas').waitFor()
  assert.equal(await app.evaluate(() => globalThis.audioCount), 2)
  await home.screenshot({ path: join(dir, 'tasks.png') })
  // 另一个项目先完成时照常提示，未结束的项目继续打字。
  await send('three', 'Stop', 'Maple')
  await pet.getByText('Codex 有新回复啦').waitFor()
  await pet.getByText('Maple', { exact: true }).waitFor()
  await click(pet, '知道了')
  await pet.locator('.puppy.typing canvas').waitFor()
  await send('four', 'PostToolUse')
  assert.equal(await app.evaluate(() => globalThis.audioCount), 3)
  await send('four', 'Interrupt')
  await home.getByText('正在执行').waitFor({ state: 'hidden' })
  await pet.locator('.puppy.idle').waitFor()
  // 只改临时数据库，不通过 Hook 发送开始和结束。再补一次真实 Python Stop，检查去重。
  db.turn('not-forwarded', 'desk')
  await pet.locator('.puppy.typing canvas').waitFor()
  await home.getByText('Desk', { exact: true }).waitFor()
  await home.screenshot({ path: join(dir, 'desktop-sync.png') })
  db.turn('not-forwarded', 'desk', 'completed')
  await pet.getByText('Codex 有新回复啦').waitFor()
  await pet.getByText('Desk', { exact: true }).waitFor()
  await click(pet, '知道了')
  await home.waitForTimeout(1600)
  await send('desk', 'Stop', 'Desk')
  assert.equal(await pet.evaluate(() => window.kuro.read().codexTip), undefined)
  assert.equal(await app.evaluate(() => globalThis.audioCount), 4)
  const sync = home.getByRole('switch', { name: '同步桌面对话' })
  await sync.click()
  await home.getByText('已关闭', { exact: true }).waitFor()
  db.turn('not-forwarded', 'resume')
  await home.waitForTimeout(1200)
  assert.equal(await pet.evaluate(() => window.kuro.read().codexWork), undefined)
  await sync.click()
  await pet.locator('.puppy.typing canvas').waitFor()
  db.turn('not-forwarded', 'resume', 'interrupted')
  await pet.locator('.puppy.idle').waitFor()
  await home.evaluate(() => window.kuro.action({ type: 'quiet', value: true }))
  await pet.waitForFunction(() => window.kuro.read().quiet)
  await send('two', 'UserPromptSubmit')
  await pet.locator('.puppy.sleep').waitFor()
  await send('two')
  assert.equal(await pet.evaluate(() => window.kuro.read().codexTip), undefined)
  assert.equal(await app.evaluate(() => globalThis.audioCount), 4)
  const toggle = home.getByRole('switch', { name: '开发者模式' })
  await toggle.click()
  await home.getByText('Codex 联动').waitFor({ state: 'hidden' })
  assert.equal(existsSync(setup.socket), false)
  assert.ok(setup.installed())
  await toggle.click()
  await home.getByText('本地通道可用').waitFor()
  // 模拟用户在外部删除部分 Hook。只保留 PostToolUse 时也必须暂停，并保留关闭入口。
  const full = readFileSync(setup.config, 'utf8')
  const { PostToolUse } = JSON.parse(full).hooks
  db.turn('not-forwarded', 'partial')
  await home.waitForFunction(() =>
    window.kuro.read().codexJobs.some((job) => job.desktop && job.status === 'running'),
  )
  writeFileSync(setup.config, JSON.stringify({ hooks: { PostToolUse } }))
  await home.waitForFunction(() => window.kuro.read().codexDesktopStatus === 'paused')
  await click(home, '检测连接')
  await home.getByText('脚本需修复').waitFor()
  assert.equal(await sync.isVisible(), true)
  assert.equal(await pet.evaluate(() => window.kuro.read().codexWork), undefined)
  await sync.click()
  writeFileSync(setup.config, full)
  await click(home, '检测连接')
  await home.getByText('本地通道可用').waitFor()
  assert.equal(await sync.isChecked(), false)
  await home.waitForTimeout(1250)
  assert.equal(await pet.evaluate(() => window.kuro.read().codexWork), undefined)
  // 不手动检测，验证后台状态与同步开关独立。活动钩子缺一条时有效 Stop 仍应完成该轮。
  await home.evaluate(() => {
    window.kuro.action({ type: 'sound', value: false })
    window.kuro.action({ type: 'quiet', value: false })
  })
  await send('cli-active', 'UserPromptSubmit')
  await pet.waitForFunction(() => window.kuro.read().codexWork === 'running')
  const missingActivity = JSON.parse(full)
  delete missingActivity.hooks.PostToolUse
  writeFileSync(setup.config, JSON.stringify(missingActivity))
  await home.getByText('脚本需修复').waitFor()
  await pet.waitForFunction(() => !window.kuro.read().codexWork)
  await send('cli-active')
  await pet.getByText('Codex 有新回复啦').waitFor()
  const serial = await home.evaluate(() => window.kuro.read().codexReply)
  await click(pet, '知道了')
  await sync.click()
  await home.waitForFunction(() => window.kuro.read().codexDesktopStatus === 'paused')
  await sync.click()
  await home.getByText('已关闭', { exact: true }).waitFor()
  assert.ok(await home.getByText('脚本需修复').isVisible())
  assert.equal(await home.getByText('本地通道可用').count(), 0)
  writeFileSync(setup.config, full)
  await home.getByText('已收到 Codex 事件').waitFor()
  await send('cli-active')
  assert.equal(await home.evaluate(() => window.kuro.read().codexReply), serial)
  // Stop 自身缺失时不接受。恢复授权条目后同一轮重投应成功。
  await send('cli-retry', 'UserPromptSubmit')
  const missingStop = JSON.parse(full)
  delete missingStop.hooks.Stop
  writeFileSync(setup.config, JSON.stringify(missingStop))
  await send('cli-retry')
  await home.getByText('脚本需修复').waitFor()
  assert.equal(await pet.evaluate(() => window.kuro.read().codexWork), undefined)
  assert.equal(await home.evaluate(() => window.kuro.read().codexReply), serial)
  writeFileSync(setup.config, full)
  await send('cli-retry')
  await pet.getByText('Codex 有新回复啦').waitFor()
  await send('cli-retry')
  assert.equal(await home.evaluate(() => window.kuro.read().codexReply), serial + 1)
  assert.equal(await sync.isChecked(), false)
  await click(home, '解除联动')
  await home.getByText('未启用').waitFor()
  assert.equal(setup.installed(), false)
  assert.equal(existsSync(setup.socket), false)
  assert.doesNotMatch(
    readFileSync(file, 'utf8'),
    /secret-content|not-forwarded|Kuro Demo|Desk\b|codexTip|lastStop|codexJobs/,
  )
  console.log('Codex desktop passed')
} finally {
  await app.close()
  db.close()
}
