// 把 macOS 登录项封装成 read 和 set，测试可以传入模拟的 app。开发环境和非 Mac 平台返回 null，界面据此隐藏入口。
// 开机自启以系统设置为准，启动时只读，尊重用户在系统里手动关闭的选择。
export function loginItem(app, platform = process.platform) {
  if (platform !== 'darwin' || !app.isPackaged) return null
  function read() {
    try {
      const { status, openAtLogin, wasOpenedAtLogin } = app.getLoginItemSettings()
      return {
        enabled: status === 'enabled' || (!status && openAtLogin),
        pending: status === 'requires-approval',
        atLogin: !!wasOpenedAtLogin,
      }
    } catch (error) {
      console.warn('无法读取登录项', error)
      return { enabled: false, error: true, atLogin: false }
    }
  }
  function set(enabled) {
    const before = read()
    if (before.error || before.enabled === enabled) return before
    try {
      app.setLoginItemSettings({ openAtLogin: enabled })
    } catch (error) {
      console.warn('无法更新登录项', error)
    }
    // 设置请求可能还在等待系统批准，重新读取实际结果，让 UI 区分待批准与设置失败。
    const after = read()
    if (!after.pending && after.enabled !== enabled) return { ...after, error: true }
    return after
  }
  return { read, set }
}
