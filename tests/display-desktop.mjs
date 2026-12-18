// 每次启动都用独立存档。保留 Electron 真窗口和 IPC，只在本进程替换系统的镜像查询结果。
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initial } from '../desktop/state.mjs'

if (process.platform !== 'darwin') process.exit(0)
const profile = mkdtempSync(join(tmpdir(), 'kuro-display-'))
const file = join(profile, 'companion.json')
const legacy = { ...initial(), morning: false, sound: false }
delete legacy.showInFullScreen
delete legacy.hideOnMirror
writeFileSync(file, JSON.stringify(legacy))
const saved = () => JSON.parse(readFileSync(file, 'utf8'))
const launch = () =>
  electron.launch({
    executablePath: process.argv[2],
    args: [...(process.argv[2] ? [] : ['.']), '--user-data-dir=' + profile],
    timeout: 18000,
  })
async function settings(app) {
  await app.firstWindow()
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 5000 })
  const home = app.windows().find((w) => !w.url().includes('#pet'))
  home.setDefaultTimeout(7000)
  await home.getByRole('button', { name: '设置', exact: true }).click()
  return home
}
let app = await launch()
try {
  const home = await settings(app)
  const toggle = (name) => home.getByRole('switch', { name, exact: true })
  const full = toggle('全屏时显示')
  const hide = toggle('投屏时自动隐藏')
  const visible = toggle('显示桌宠')
  const status = (value) =>
    home.waitForFunction((v) => window.kuro.read().mirrorStatus === v, value)
  const isVisible = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().endsWith('#pet'))
        .isVisible(),
    )
  assert.equal(await full.isChecked(), true)
  assert.equal(await hide.isChecked(), false)
  assert.equal(await isVisible(), true)
  await app.evaluate(({ BrowserWindow }) => {
    const pet = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#pet'))
    const original = pet.setVisibleOnAllWorkspaces.bind(pet)
    globalThis.modes = []
    pet.setVisibleOnAllWorkspaces = (all, options) => {
      globalThis.modes.push([all, options.visibleOnFullScreen])
      return original(all, options)
    }
  })
  await full.click()
  await home.waitForFunction(() => window.kuro.read().showInFullScreen === false)
  await full.click()
  await home.waitForFunction(() => window.kuro.read().showInFullScreen)
  assert.deepEqual(await app.evaluate(() => globalThis.modes), [
    [false, false],
    [true, true],
  ])
  // 先调用一次真实 macOS 查询。实际投屏的 Mac 也可以跑这组测试。
  await hide.click()
  await home.waitForFunction(() => ['mirrored', 'clear'].includes(window.kuro.read().mirrorStatus))
  console.log('Mac mirror status', await home.evaluate(() => window.kuro.read().mirrorStatus))
  await app.evaluate(() => {
    const cp = process.getBuiltinModule('child_process')
    const original = cp.execFile
    cp.execFile = (command, args, options, done) => {
      if (command === '/usr/bin/osascript' && args.at(-1).includes('CGDisplayIsInMirrorSet'))
        return done(null, globalThis.mirrorResult)
      return original(command, args, options, done)
    }
  })
  async function project(result, expected = result) {
    await app.evaluate(({ screen }, output) => {
      globalThis.mirrorResult = output
      screen.emit('display-added', {}, screen.getPrimaryDisplay())
    }, result)
    await status(expected)
    assert.equal(await isVisible(), expected === 'clear' && saved().visible)
  }
  await project('mirrored')
  await home.getByText('正在镜像，已隐藏桌宠并暂停提示音').waitFor()
  assert.equal(await visible.isChecked(), true)
  assert.equal(saved().visible, true)
  assert.equal(saved().mirrorStatus, undefined)
  await visible.click()
  await project('clear')
  assert.equal(await isVisible(), false)
  await project('mirrored')
  await visible.click()
  assert.equal(await isVisible(), false)
  await project('clear')
  assert.equal(await isVisible(), true)
  await project('unexpected', 'error')
  await hide.click()
  await status('off')
  assert.equal(await isVisible(), true)
  await full.click()
  await hide.click()
  await status('error')
  assert.equal(saved().showInFullScreen, false)
  assert.equal(saved().hideOnMirror, true)
} finally {
  await app.close()
}
app = await launch()
try {
  const home = await settings(app)
  assert.equal(await home.getByRole('switch', { name: '全屏时显示' }).isChecked(), false)
  assert.equal(await home.getByRole('switch', { name: '投屏时自动隐藏' }).isChecked(), true)
  await home.waitForFunction(() => ['mirrored', 'clear'].includes(window.kuro.read().mirrorStatus))
  console.log('全屏窗口设置、镜像隐藏、恢复、手动优先、失败保护和重启通过')
} finally {
  await app.close()
}
