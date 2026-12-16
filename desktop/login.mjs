// macOS owns this preference. Reading it on launch must never re-enable a
// login item the user has turned off in System Settings.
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
    const after = read()
    if (!after.pending && after.enabled !== enabled) return { ...after, error: true }
    return after
  }
  return { read, set }
}
