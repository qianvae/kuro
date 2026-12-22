// 在开发和打包时使用随 Mac 开发工具提供的 Swift 编译器。独立程序放在 asar 外，
// 避免运行时解压，也让日历查询与 Electron 主线程互不阻塞。
import { execFileSync } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

export const calendarTool = resolve('release/KuroCalendar')
export function buildCalendar() {
  const source = resolve('native/Calendar.swift')
  const info = resolve('native/Calendar.plist')
  mkdirSync('release', { recursive: true })
  const last = statSync(calendarTool, { throwIfNoEntry: false })?.mtimeMs || 0
  if (last > Math.max(statSync(source).mtimeMs, statSync(info).mtimeMs)) return
  const flags = ['-sectcreate', '__TEXT', '__info_plist', info].flatMap((v) => ['-Xlinker', v])
  execFileSync(
    '/usr/bin/xcrun',
    [
      'swiftc',
      '-target',
      (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx12.0',
      source,
      ...flags,
      '-o',
      calendarTool,
    ],
    { stdio: 'inherit' },
  )
  execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', calendarTool])
}
if (process.argv[1] === resolve('desktop/build-calendar.mjs') && process.platform === 'darwin') {
  try {
    buildCalendar()
  } catch {
    console.warn('日历工具未编译。安装 Xcode 命令行工具后可重试，其他功能仍可使用。')
  }
}
