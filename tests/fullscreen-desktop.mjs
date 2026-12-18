import { _electron as electron } from 'playwright-core'
import { initial } from '../desktop/state.mjs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'

// 手动运行的跨应用测试，会短暂切换 Mac 的全屏空间。Electron isVisible() 只能说明
// 桌宠窗口未被隐藏，所以用系统返回的前后顺序检查它是否真的出现在另一个应用的上方。
if (process.platform !== 'darwin') process.exit(0)
assert.ok(process.argv[2], '请传入打包后的 Kuro.app/Contents/MacOS/Kuro 路径')
const dir = mkdtempSync(join(tmpdir(), 'kuro-full-check-'))
writeFileSync(
  join(dir, 'companion.json'),
  JSON.stringify({ ...initial(), morning: false, sound: false }),
)
const app = await electron.launch({
  executablePath: process.argv[2],
  args: ['--user-data-dir=' + dir],
})
let other
try {
  await app.firstWindow()
  await wait(1500)
  const home = app.windows().find((w) => !w.url().endsWith('#pet'))
  const screen = await app.evaluate(({ BrowserWindow, screen }) => {
    const pet = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('#pet'))
    const rect = screen.getDisplayMatching(pet.getBounds()).bounds
    return rect
  })
  // 第二个应用与桌宠放在同一个显示器，避免把另一块屏幕上的桌宠误判成全屏可见。
  const file = join(dir, 'check.cjs')
  writeFileSync(
    file,
    `const {app,BrowserWindow}=require('electron')
 app.whenReady().then(()=>{const w=new BrowserWindow({x:${screen.x + 40},y:${screen.y + 60}, width:600,height:400,title:"全屏显示验证", backgroundColor:"#405060"});w.loadURL("data:text/html,<title>Full Screen Check</title>")})`,
  )
  other = await electron.launch({ args: [file, '--user-data-dir=' + join(dir, 'fullscreen')] })
  await other.firstWindow()
  // 只返回两个测试进程的窗口尺寸和层级，不截图，也不读取其他窗口的标题。
  const pids = JSON.stringify([app.process().pid, other.process().pid])
  const onScreen = () =>
    JSON.parse(
      execFileSync(
        '/usr/bin/osascript',
        [
          '-l',
          'JavaScript',
          '-e',
          `ObjC.import("CoreGraphics");JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1,0))).filter(w=>${pids}.includes(w.kCGWindowOwnerPID) && w.kCGWindowBounds.Width>=320 && w.kCGWindowBounds.Height>100).map(w=>[w.kCGWindowOwnerPID,w.kCGWindowBounds.Width,w.kCGWindowBounds.Height,w.kCGWindowLayer,w.kCGWindowBounds.X]))`,
        ],
        { encoding: 'utf8' },
      ),
    )
  for (const enabled of [true, false, true]) {
    await home.evaluate((v) => window.kuro.action({ type: 'showInFullScreen', value: v }), enabled)
    await wait(600)
    await other.evaluate(({ BrowserWindow, app }) => {
      app.focus({ steal: true })
      const win = BrowserWindow.getAllWindows()[0]
      win.show()
      win.focus()
      win.setFullScreen(true)
    })
    // isFullScreen() 为真时，空间切换动画也可能还没结束。确认目标窗口已经滑到屏幕原点。
    await wait(1000)
    let windows
    const target = ([pid, width, , , x]) =>
      pid === other.process().pid && width === screen.width && x === screen.x
    for (let attempt = 0; attempt < 16; attempt++) {
      await wait(350)
      windows = onScreen()
      if (windows.some(target)) break
    }
    await wait(600)
    windows = onScreen()
    const actual = await other.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].isFullScreen(),
    )
    const pi = windows.findIndex(([pid, w]) => pid === app.process().pid && w === 320)
    const oi = windows.findIndex(target)
    console.log({ enabled, actual, windows, petAbove: pi >= 0 && pi < oi })
    assert.ok(actual && oi >= 0, '测试窗口未进入指定显示器的全屏空间')
    assert.equal(pi >= 0 && pi < oi, enabled)
    await other.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setFullScreen(false),
    )
    await wait(2500)
  }
} finally {
  await other?.close()
  await app.close()
}
