// macOS 镜像时，多个物理屏幕可能共用一个逻辑桌面。只看 Electron 屏幕数量，
// 既会漏掉镜像，也会把普通的扩展桌面当成投屏。逐个查询系统的镜像组标志即可。
// 这段固定脚本只在开启自动隐藏后运行，不访问屏幕内容，也不需要用户安装编译器。
import childProcess from 'node:child_process'

const query = `
  ObjC.import('AppKit')
  ObjC.import('CoreGraphics')
  function run() {
    const screens = $.NSScreen.screens
    if (!screens.count) throw Error('No active display')
    for (let i = 0; i < screens.count; i++) {
      const info = screens.objectAtIndex(i).deviceDescription
      const id = ObjC.unwrap(info.objectForKey('NSScreenNumber'))
      if ($.CGDisplayIsInMirrorSet(id)) return 'mirrored'
    }
    return 'clear'
  }
`

export function readMirror() {
  return new Promise((resolve) => {
    childProcess.execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', query],
      { timeout: 3000 },
      (error, stdout) => {
        const result = stdout?.trim()
        resolve(!error && ['mirrored', 'clear'].includes(result) ? result : 'error')
      },
    )
  })
}

// 主进程只存用户偏好，镜像状态留在当前进程。首次检查、切屏和唤醒时先收起，
// 等最后一次检测确认安全再展示。后台补查不切回 checking，以免每次检查都闪烁。
export function mirrorMonitor(onChange, read = readMirror) {
  let timer,
    generation = 0,
    active = false
  function check() {
    if (!active) return
    const current = ++generation
    clearTimeout(timer)
    onChange('checking')
    // 一次插拔可能连续产生多次屏幕事件，等布局稳定后只查询一次。
    timer = setTimeout(async function poll() {
      const status = await read()
      if (current !== generation) return
      onChange(status)
      // 部分镜像切换不改变桌面尺寸，定时补查；系统暂时不可用时缩短重试间隔。
      timer = setTimeout(poll, status === 'error' ? 3000 : 15000)
    }, 250)
  }
  function stop() {
    active = false
    generation++
    clearTimeout(timer)
  }
  return {
    check,
    stop,
    enable(value) {
      stop()
      if (!value) return onChange('off')
      active = true
      check()
    },
  }
}
