const {
  app,
  BrowserWindow,
  Menu,
  net,
  Tray,
  ipcMain,
  screen,
  powerMonitor,
  nativeImage,
  Notification,
  shell,
  dialog,
} = require('electron')
const fs = require('node:fs')
const path = require('node:path')

// Keep the application identity and existing userData/inbox path stable.
app.setName('Kuro')
if (!app.requestSingleInstanceLock()) app.quit()
else
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      dialog.showErrorBox('Kuro 无法启动', String(e))
      app.quit()
    })

async function start() {
  const { initial, update, snapshot, playDuration, petName } = await import('./state.mjs')
  const { loginItem } = await import('./login.mjs')
  const { morningAction, weatherService } = await import('./briefing.mjs')
  const weather = weatherService((url, options) => net.fetch(url, options))
  const login = loginItem(app)
  let loginStatus = login?.read()
  const startedAtLogin = loginStatus?.atLogin
  const dir = app.getPath('userData')
  const { reports, readReport } = await import('./inbox.mjs')
  const inbox = path.join(dir, 'inbox')
  fs.mkdirSync(inbox, { recursive: true, mode: 0o700 })
  let mail = []
  const file = path.join(dir, 'companion.json')
  fs.mkdirSync(dir, { recursive: true })
  let state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : initial()
  let quitting = false,
    drag,
    interactive = false
  const webPreferences = {
    preload: path.join(__dirname, 'preload.cjs'),
    sandbox: true,
    autoplayPolicy: 'no-user-gesture-required',
    contextIsolation: true,
    nodeIntegration: false,
  }
  const panel = new BrowserWindow({
    width: 920,
    height: 680,
    minWidth: 790,
    minHeight: 628,
    show: false,
    title: petName + '的小窝',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 25 },
    backgroundColor: '#faf9f5',
    webPreferences,
  })
  const pet = new BrowserWindow({
    width: 320,
    height: state.size + 144,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    fullscreenable: false,
    focusable: false,
    backgroundColor: '#00000000',
    webPreferences,
  })
  pet.setAlwaysOnTop(true, 'floating')
  pet.setIgnoreMouseEvents(true, { forward: true })
  pet.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false })
  function place(x, y, width, height, area) {
    const { x: left, y: top, width: w, height: h } = area
    pet.setBounds({
      width,
      height,
      x: Math.round(Math.min(left + w - width, Math.max(left, x))),
      y: Math.round(Math.min(top + h - height, Math.max(top, y))),
    })
  }
  function position(reset = false) {
    const { workArea: b } = reset
      ? screen.getPrimaryDisplay()
      : screen.getDisplayMatching(pet.getBounds())
    const width = 320,
      height = state.size + 144
    const old = pet.getBounds()
    place(
      reset ? b.x + b.width - width : old.x,
      reset ? b.y + b.height - height : old.y + old.height - height,
      width,
      height,
      b,
    )
  }
  if (state.position) {
    const { x, y } = state.position
    const { width, height } = pet.getBounds()
    place(x, y, width, height, screen.getDisplayMatching({ x, y, width, height }).workArea)
  } else position(true)
  function remember() {
    const { x, y } = pet.getBounds()
    if (state.position?.x !== x || state.position?.y !== y)
      commit({ type: 'position', value: { x, y } })
  }
  screen.on('display-removed', () => position(true))
  screen.on('display-metrics-changed', () => position())
  function open(page, id) {
    if (page === 'morning') commit({ type: 'closeMorning' })
    panel.show()
    panel.focus()
    if (page) panel.webContents.send('page', page, id)
  }
  function toggle() {
    commit({ type: 'visible', value: !state.visible })
  }
  function menu() {
    const activity = state.activity?.name ?? (state.quiet ? 'sleep' : 'idle')
    function select(value) {
      commit({ type: 'activity', value })
    }
    return Menu.buildFromTemplate([
      {
        label: activity === 'play' ? '收起球' : '一起玩球',
        click: () => select(activity === 'play' ? (state.quiet ? 'sleep' : 'idle') : 'play'),
      },
      {
        label: activity === 'sleep' ? '叫醒' + petName : '趴下睡觉',
        click: () => select(activity === 'sleep' ? 'idle' : 'sleep'),
      },
      { type: 'separator' },
      { label: '打开' + petName + '的小窝', click: () => open('home') },
      { label: '晨间简报', click: () => open('morning') },
      { label: '我的任务', click: () => open('tasks') },
      { label: '收件箱', click: () => open('inbox') },
      {
        label: '试试送信',
        enabled: state.visible,
        submenu: [
          { label: '叼信封', click: () => pet.webContents.send('play', 'jobs') },
          { label: '叼报纸', click: () => pet.webContents.send('play', 'news') },
        ],
      },
      { label: '生活提醒', click: () => open('reminders') },
      { type: 'separator' },
      {
        label: '安静陪伴',
        type: 'checkbox',
        checked: state.quiet,
        click: () => commit({ type: 'quiet', value: !state.quiet }),
      },
      { label: state.visible ? '隐藏桌宠' : '显示桌宠', click: toggle },
      {
        label: '回到右下角',
        click: () => {
          position(true)
          remember()
          if (!state.visible) toggle()
        },
      },
      { type: 'separator' },
      { role: 'quit', label: '退出桌宠' },
    ])
  }
  // Monochrome template bitmap follows the system menu-bar appearance.
  const pixels = Buffer.alloc(36 * 36 * 4)
  for (let y = 0; y < 36; y++)
    for (let x = 0; x < 36; x++) {
      if (
        [
          [5, 15, 4, 5],
          [13, 8, 4, 5],
          [23, 8, 4, 5],
          [31, 15, 4, 5],
          [18, 22, 8, 7],
          [13, 27, 7, 6],
          [23, 27, 7, 6],
        ].some(([cx, cy, w, h]) => ((x - cx) / w) ** 2 + ((y - cy) / h) ** 2 <= 1)
      )
        pixels[4 * (36 * y + x) + 3] = 255
    }
  const icon = nativeImage.createFromBitmap(pixels, { width: 36, height: 36, scaleFactor: 2 })
  icon.setTemplateImage(true)
  const tray = new Tray(icon)
  tray.setToolTip('小黑柴' + petName)
  tray.on('click', () => open('home'))
  tray.on('right-click', () => tray.popUpContextMenu(menu()))
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
  )
  const view = () => ({ ...state, mail, loginStatus })
  function broadcast() {
    for (const win of [pet, panel]) win.webContents.send('state', view())
  }
  function refreshInbox(startup = false) {
    try {
      const next = reports(inbox, undefined, console.warn).map(
        ({ id, kind, date, summary, at, items }) => ({
          id,
          kind,
          date,
          summary,
          at,
          count: items.length,
        }),
      )
      if (JSON.stringify(next) === JSON.stringify(mail)) return
      const fresh = next.find(
        (m) => !mail.some((old) => old.id === m.id) && !state.readMail?.includes(m.id),
      )
      mail = next
      if (startup) return
      broadcast()
      if (
        fresh &&
        !state.visible &&
        !panel.isVisible() &&
        !state.quiet &&
        Notification.isSupported()
      ) {
        const n = new Notification({
          silent: true,
          title: petName + '收到新报告啦',
          body: fresh.kind === 'news' ? '技术资讯日报' : '天津招聘周报',
        })
        n.on('click', () => open('inbox', fresh.id))
        n.show()
      }
    } catch (e) {
      console.warn('无法读取收件箱', e)
    }
  }
  function commit(action) {
    const next = update(state, action)
    if (next === state) return
    const previous = state
    if (action.type !== 'activity') {
      fs.writeFileSync(file + '.tmp', JSON.stringify(snapshot(next)), { mode: 0o600 })
      fs.renameSync(file + '.tmp', file)
    }
    state = next
    if (state.size !== previous.size) {
      position()
      remember()
    }
    if (state.visible !== previous.visible) {
      if (state.visible) pet.showInactive()
      else pet.hide()
    }
    broadcast()
    if (
      !state.visible &&
      !panel.isVisible() &&
      state.alerts.length &&
      state.alerts[0].id !== previous.alerts[0]?.id
    ) {
      const alert = state.alerts[0]
      if (Notification.isSupported()) {
        const n = new Notification({
          title: petName + '提醒你',
          body: alert.title,
          silent: alert.task,
        })
        n.on('click', () => open('home'))
        n.show()
      }
      panel.showInactive()
    }
  }
  ipcMain.on('read', (e) => {
    e.returnValue = view()
  })
  ipcMain.on('report', (e, id) => {
    try {
      e.returnValue = readReport(inbox, id)
    } catch {
      e.returnValue = null
    }
  })
  ipcMain.handle('weather', (event) => {
    if (event.sender === panel.webContents || event.sender === pet.webContents) return weather()
    return null
  })
  ipcMain.on('forecastSource', (event) => {
    if (event.sender === panel.webContents) void shell.openExternal('https://open-meteo.com/')
  })
  ipcMain.handle('source', async (e, id, index) => {
    if (e.sender !== panel.webContents || !Number.isInteger(index)) return false
    try {
      const { url } = readReport(inbox, id).items[index]
      await shell.openExternal(url)
      return true
    } catch {
      return false
    }
  })
  ipcMain.on('action', (event, action) => {
    if (action.type !== 'login') return commit(action)
    if (!login || event.sender !== panel.webContents || typeof action.value !== 'boolean') return
    loginStatus = login.set(action.value)
    broadcast()
  })
  panel.on('focus', () => {
    if (!login) return
    loginStatus = login.read()
    broadcast()
  })
  ipcMain.on('page', (_, page, id) => open(page, id))
  ipcMain.on('play', () => pet.webContents.send('play', 'hug'))
  ipcMain.on('menu', () => menu().popup({ window: pet }))
  ipcMain.on('hit', (_, on) => {
    interactive = on
    if (!drag) pet.setIgnoreMouseEvents(!on, { forward: true })
  })
  ipcMain.on('move', (_, phase) => {
    const cursor = screen.getCursorScreenPoint()
    if (phase === 'start') {
      const box = pet.getBounds()
      drag = { x: cursor.x - box.x, y: cursor.y - box.y }
    } else if (phase === 'end') {
      drag = null
      remember()
      pet.setIgnoreMouseEvents(!interactive, { forward: true })
    } else if (drag) {
      const { width, height } = pet.getBounds()
      place(
        cursor.x - drag.x,
        cursor.y - drag.y,
        width,
        height,
        screen.getDisplayNearestPoint(cursor).workArea,
      )
    }
  })
  for (const win of [pet, panel]) {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    win.on('close', (e) => {
      if (!quitting) {
        e.preventDefault()
        win.hide()
      }
    })
  }
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('second-instance', () => open())
  const index = path.join(__dirname, '../dist/index.html')
  // Seed the initial snapshot so reopening Kuro never replays old unread mail.
  refreshInbox(true)
  await Promise.all([panel.loadFile(index), pet.loadFile(index, { hash: 'pet' })])
  if (!startedAtLogin) open()
  if (state.visible) pet.showInactive()
  app.on('activate', () => open())
  // Atomic deliveries change the directory timestamp. Also rescan after Mac sleep.
  let lastChange = 0
  function tick() {
    const now = Date.now()
    try {
      const changed = fs.statSync(inbox).mtimeMs
      if (lastChange !== changed) {
        refreshInbox()
        lastChange = changed
      }
    } catch {
      lastChange = 0
    }
    if (
      (state.activity?.name === 'play' && now - state.activity.since >= playDuration) ||
      state.tasks.some((t) => t.due && !t.fired && !t.done && t.due <= now) ||
      state.reminders.some((r) => r.next && r.next <= now)
    )
      commit({ type: 'tick' })
    const morning = morningAction(state, now)
    if (morning) commit({ type: morning })
  }
  tick()
  const timer = setInterval(tick, 1000)
  // Both cursor and content bounds are in screen DIPs, including on Retina displays.
  // Keep the raw screen position here. Only the pet receives a relative gaze target.
  let previousCursor
  const gazeTimer = setInterval(() => {
    if (
      drag ||
      state.quiet ||
      !pet.isVisible() ||
      (state.activity && state.activity.name !== 'idle')
    ) {
      previousCursor = undefined
      return
    }
    const cursor = screen.getCursorScreenPoint()
    if (previousCursor?.x === cursor.x && previousCursor.y === cursor.y) return
    previousCursor = cursor
    const box = pet.getContentBounds()
    pet.webContents.send(
      'gaze',
      (cursor.x - box.x - box.width / 2) / state.size,
      (cursor.y - box.y - box.height) / state.size + 0.64,
    )
  }, 80)
  powerMonitor.on('resume', tick)
  powerMonitor.on('resume', () => refreshInbox())
  app.on('will-quit', () => {
    clearInterval(timer)
    clearInterval(gazeTimer)
    tray.destroy()
  })
}
