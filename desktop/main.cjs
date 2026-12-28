/**
 * Electron 主进程入口。全应用只有这里持有桌面版的权威状态，也由这里管理窗口、文件和定时器。
 * 读代码时先找 start 创建了哪些资源，再跟着 commit 看一次用户操作怎样影响两个窗口。
 * 具体业务规则在 state.mjs，主进程负责执行读写磁盘、显示窗口等副作用。
 */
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

// 应用名参与 userData 路径的生成。给狗改名应改 petName，改这里会影响旧数据的查找。
app.setName('Kuro')
// 后启动的实例退出，让已有实例响应 second-instance，避免两个进程同时调度提醒、写同一份文件。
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
  const { initial, update, snapshot, orderedAlerts, playDuration, petName, napPhase } =
    await import('./state.mjs')
  const { projectRoot, inspectProject, projectMonitor } = await import('./developer.mjs')
  const { desktopMonitor } = await import('./codex-desktop.mjs')
  const { codexTasks } = await import('./codex-tasks.mjs')
  const { codexSetup, codexReceiver } = await import('./codex.mjs')
  const { calendarMonitor, readCalendar } = await import('./calendar.mjs')
  const { mirrorMonitor } = await import('./display.mjs')
  const { loginItem } = await import('./login.mjs')
  const { morningAction, weatherService, forecastDate } = await import('./briefing.mjs')
  const weather = weatherService((url, options) => net.fetch(url, options))
  // 天气穿搭和手动打开简报共用同一个缓存及在途请求。只广播结果，不写入个人存档。
  let outfitForecast,
    nextForecast = 0,
    pendingForecast
  function needsWeather() {
    return state.dailyOutfit !== false && state.weatherOutfit !== false
  }
  async function queryForecast() {
    const result = await weather()
    if (!quitting && needsWeather() && result !== outfitForecast) {
      outfitForecast = result
      broadcast()
    }
    return result
  }
  function checkForecast(now) {
    if (!needsWeather()) {
      outfitForecast = undefined
      nextForecast = 0
      return
    }
    if (pendingForecast || now < nextForecast) return
    if (outfitForecast && outfitForecast.date !== forecastDate.format(now)) {
      outfitForecast = undefined
      broadcast()
    }
    // 最晚在北京时间次日零点换预报。断网时 15 分钟后再试，避免每秒轮询网络。
    pendingForecast = queryForecast().then((result) => {
      const at = Date.now()
      const midnight = Date.parse(forecastDate.format(at) + 'T00:00:00+08:00') + 86400000
      nextForecast = needsWeather()
        ? Math.min(midnight, result && !result.stale ? result.at + 3600000 : at + 900000)
        : 0
      pendingForecast = undefined
    })
  }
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
  // 两个窗口共用同一份 preload。页面通过 window.kuro 请求能力，文件系统和系统菜单留在主进程。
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
  // 透明窗口底部画狗，上方预留 144 个逻辑像素给气泡。关闭焦点可避免桌宠抢走输入框的键盘焦点。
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
  // 只调整透明窗口，小窝维持普通窗口。
  function applyFullScreen() {
    const enabled = state.showInFullScreen !== false
    // 先更新窗口的全屏能力，再设置能加入的空间。仅清除 visibleOnFullScreen 时，
    // macOS 仍可能让悬浮窗跨入全屏空间，因此关闭时同时把大壮留在当前普通桌面。
    if (process.platform === 'darwin') pet.setFullScreenable(enabled)
    pet.setVisibleOnAllWorkspaces(enabled, { visibleOnFullScreen: enabled })
  }
  applyFullScreen()
  const mac = process.platform === 'darwin'
  let mirrorStatus = mac && state.hideOnMirror ? 'checking' : 'off'
  const mirrorHidden = () => mirrorStatus !== 'off' && mirrorStatus !== 'clear'
  // 所有显示入口共用同一条规则。投屏期间修改「显示桌宠」只改变偏好，结束时按最新偏好恢复。
  function syncPet() {
    if (state.visible && !mirrorHidden()) pet.showInactive()
    else pet.hide()
  }
  const mirror = mirrorMonitor((status) => {
    if (quitting || status === mirrorStatus) return
    const wasHidden = mirrorHidden()
    mirrorStatus = status
    if (wasHidden !== mirrorHidden()) syncPet()
    broadcast()
  })
  // 用当前显示器的工作区限制窗口边界，避开菜单栏和 Dock。副屏的起点可能为负，不能直接从 0 开始夹取。
  function place(x, y, width, height, area) {
    const { x: left, y: top, width: w, height: h } = area
    pet.setBounds({
      width,
      height,
      x: Math.round(Math.min(left + w - width, Math.max(left, x))),
      y: Math.round(Math.min(top + h - height, Math.max(top, y))),
    })
  }
  // 缩放时让窗口底边保持不变。用旧的底边坐标减去新高度，大壮的脚就不会随窗口变高而往下跳。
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
  screen.on('display-added', mirror.check)
  screen.on('display-removed', () => {
    mirror.check()
    position()
  })
  screen.on('display-metrics-changed', (_, display, changed) => {
    // 菜单栏或 Dock 的显隐只改变工作区，进入全屏时不需要因此收起桌宠。
    if (changed.some((key) => key !== 'workArea')) mirror.check()
    position()
  })
  function open(page, id) {
    if (page === 'morning') commit({ type: 'readMorning' })
    panel.show()
    panel.focus()
    if (page) panel.webContents.send('page', page, id)
  }
  function toggle() {
    commit({ type: 'visible', value: !state.visible })
  }
  // 自动小睡不写入 activity。手动睡觉、安静陪伴由用户决定，键鼠恢复活动时不能把它们唤醒。
  let nap
  function naturalRest() {
    if (state.quiet || (state.activity && state.activity.name !== 'idle')) return
    if (
      state.alerts.length ||
      calendar.tip ||
      state.morningUntil ||
      codexTip ||
      jobs[0]?.status === 'running'
    )
      return
    return nap
  }
  function checkNap() {
    const next =
      state.napMinutes === 0
        ? undefined
        : napPhase(powerMonitor.getSystemIdleTime(), state.napMinutes)
    if (next === nap) return
    nap = next
    broadcast()
  }
  // 每次打开菜单时按最新状态重建。睡觉和玩球会改变共享活动，试送只通知桌宠播放临时动作。
  function menu() {
    const activity = naturalRest() ?? state.activity?.name ?? (state.quiet ? 'sleep' : 'idle')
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
      { label: '开发者模式', click: () => open('developer') },
      { label: '我的任务', click: () => open('tasks') },
      { label: '收件箱', click: () => open('inbox') },
      {
        label: '试试送信',
        enabled: state.visible && !mirrorHidden(),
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
  // 按坐标画一个爪印位图。标记为模板图后，macOS 会按菜单栏的明暗模式着色。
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
  // Codex 的连接状态、最近一次 Stop 时间和气泡均不进入 companion.json。
  const setup = codexSetup(dir)
  let codexTip, codexTimer, lastStop, codexListening
  // 窗口只需识别是否为一条新回复，不必拿到真实的接收时间。切换隐私偏好不会重播提示音。
  let tipSerial = 0,
    replySerial = 0
  const work = codexTasks()
  let jobs = []
  let hookStatus, desktopStatus
  // 两路共用任务表、气泡和声音。只有接到完成事件才更新最近回复时间。
  function receiveCodex(event) {
    const now = Date.now()
    const result = event.test ? event : work.accept(event, now)
    if (event.kind === 'stop' && result) {
      lastStop = now
      replySerial++
    }
    updateWork(result)
  }
  const bridge = codexReceiver(setup, (event) => {
    if (quitting || !state.developer || !codexListening) return false
    const { mode, stopReady } = refreshHooks()
    if (mode !== 'ready' && !(stopReady && (event.test || event.kind === 'stop'))) return false
    receiveCodex(event)
    return true
  })
  const desktop = desktopMonitor(path.dirname(setup.config), ({ status, events }) => {
    // 查询期间用户可能撤掉 Hook 或关闭同步，返回时重新检查，旧结果不会进入任务表。
    if (!canSyncDesktop()) return
    if (desktopStatus !== status) {
      desktopStatus = status
      broadcast()
    }
    for (const event of events) receiveCodex(event)
  })
  function pauseDesktop(status, hooksIncomplete = false) {
    desktop.stop()
    desktopStatus = status
    work.removeUntracked(hooksIncomplete)
    jobs = work.list()
    clearCodex()
  }
  // Hook 完整性独立于同步偏好和 SQLite 状态。即使关闭数据库，仍检查正在监听的
  // Hook，及时结束失去跟踪的工作动画。配置正常后允许新事件或迟到的 Stop 再进入。
  function refreshHooks() {
    let check
    try {
      check = setup.inspect()
    } catch {
      check = { mode: 'error', stopReady: false }
    }
    if (check.mode === 'off') {
      stopCodex()
      return check
    }
    const changed = hookStatus !== check.mode
    hookStatus = check.mode
    if (hookStatus !== 'ready') {
      const next = state.codexDesktop === false ? undefined : 'paused'
      if (changed || desktopStatus !== next) pauseDesktop(next, true)
    } else if (changed) {
      if (desktopStatus === 'paused') desktopStatus = undefined
      broadcast()
    }
    return check
  }
  function canSyncDesktop() {
    if (!codexListening || !state.developer || quitting) return false
    return refreshHooks().mode === 'ready' && state.codexDesktop !== false
  }
  function pollDesktop() {
    if (canSyncDesktop()) desktop.poll()
  }
  // 状态变化时才广播。主进程只传开始和结束时刻，每秒递增的计时器留在可见的开发页。
  function updateWork(result) {
    if (!result) return
    jobs = work.list()
    // 普通状态变化返回 true，只刷新工作列表。只有轮次完成和手动测试才带气泡数据。
    if (result !== true && !state.quiet) {
      clearTimeout(codexTimer)
      codexTip = { ...result, serial: ++tipSerial }
      codexTimer = setTimeout(clearCodex, 30000)
      if (!result.test && !state.visible && !mirrorHidden() && Notification.isSupported()) {
        const n = new Notification({
          title: petName + '提醒你',
          body: 'Codex 有新回复啦',
          silent: true,
        })
        n.on('click', () => void openCodex())
        n.show()
      }
    }
    broadcast()
  }
  function clearCodex() {
    clearTimeout(codexTimer)
    codexTip = undefined
    if (!quitting) broadcast()
  }
  function openCodex() {
    const { execFile } = require('node:child_process')
    const current = codexTip
    return new Promise((resolve) =>
      execFile('/usr/bin/open', ['-b', 'com.openai.codex'], (error) => {
        if (!error && current === codexTip) clearCodex()
        resolve(error ? 'error' : 'ok')
      }),
    )
  }
  // 初次连接与并发的手动检测共用启动过程。失败只影响联动，其他提醒仍可使用。
  async function listenCodex() {
    if (!codexListening)
      codexListening = bridge.start().catch((error) => {
        codexListening = undefined
        throw error
      })
    await codexListening
  }
  function startCodex() {
    if (!state.developer) {
      stopCodex()
      return
    }
    try {
      if (setup.installed()) void listenCodex().catch(() => console.warn('Codex 本地通道启动失败'))
    } catch {
      console.warn('Codex Hook 配置无法读取')
    }
  }
  function stopCodex(mode = 'off') {
    hookStatus = mode
    desktop.stop()
    desktopStatus = undefined
    work.clear()
    jobs = []
    lastStop = undefined
    if (codexListening) bridge.close()
    codexListening = undefined
    clearCodex()
  }
  // 只有手动开启时才允许请求日历权限。重启、定时刷新和唤醒都走只读查询。
  const calendarTool = app.isPackaged
    ? path.join(process.resourcesPath, 'KuroCalendar')
    : path.join(__dirname, '../release/KuroCalendar')
  const calendar = calendarMonitor(
    (request, signal) => readCalendar(calendarTool, request, signal),
    () => {
      if (!quitting) broadcast()
    },
  )
  let calendarCue = 0
  function meetingVisible() {
    return !state.quiet && !mirrorHidden()
  }
  // 隐私模式默认开启。在主进程先裁剪字段，避免原始项目名留在页面状态或悬浮提示中。
  // 开启投屏自动隐藏时，即使用户平时选择显示详情，也只给小窝发送匿名状态。
  function codexView(sender) {
    const privateMode = state.codexPrivacy !== false || mirrorHidden()
    const inPanel = sender === panel.webContents
    return {
      codexTip:
        privateMode && codexTip ? { serial: codexTip.serial, test: codexTip.test } : codexTip,
      codexHookStatus: inPanel ? hookStatus : undefined,
      codexDesktopStatus: inPanel ? desktopStatus : undefined,
      codexJobs: !inPanel
        ? undefined
        : privateMode
          ? jobs.map(({ id, status, desktop }) => ({ id, status, desktop }))
          : jobs,
      codexWork: jobs[0]?.status === 'running' ? 'running' : undefined,
      codexReply: inPanel && lastStop ? replySerial : undefined,
      lastStop: inPanel && !privateMode ? lastStop : undefined,
    }
  }
  // 系统、收件箱和 Codex 状态只在运行时合并，Git 项目列表仅供小窝展示。
  const view = (sender) => ({
    ...state,
    // 小窝的开关表示长期偏好。桌宠根据实际可见性决定是否开始送信。
    visible: state.visible && (sender === panel.webContents || !mirrorHidden()),
    mirrorStatus: mac ? mirrorStatus : undefined,
    mirrorHidden: mirrorHidden(),
    alerts: orderedAlerts(state.alerts, meetingVisible() ? calendar.tip : undefined),
    calendarCue,
    calendarStatus: mac ? calendar.status : undefined,
    agenda: sender === panel.webContents && state.calendarEnabled ? calendar.today() : undefined,
    outfitForecast,
    naturalRest: naturalRest(),
    mail,
    loginStatus,
    ...codexView(sender),
    projects: sender === panel.webContents ? state.projects : undefined,
  })
  // 日历不写入持久化的 state.alerts，必须在消费日历提示音的同一位置处理隐藏窗口。
  // 锁屏通知不展示会名。Web Audio 负责声音，系统通知始终静音。
  let meetingNotice
  function closeMeetingNotice() {
    // 先解除关联，防止系统在 close 时回调上一条通知，影响刚替换的新通知。
    const previous = meetingNotice
    meetingNotice = undefined
    previous?.notice.close()
  }
  function notifyMeeting(tip) {
    const fallback = () => {
      if (!quitting && meetingVisible() && calendar.tip && !state.visible && !panel.isVisible())
        panel.showInactive()
    }
    if (!Notification.isSupported()) return fallback()
    const time = new Date(tip.calendarStart).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    const notice = new Notification({
      title: petName + '提醒你',
      body: tip.others.length
        ? '未来 10 分钟有 ' + (tip.others.length + 1) + ' 场日程，最早 ' + time
        : time + ' 有日程，点击查看',
      silent: true,
    })
    // 只保留通知实际展示的两项信息。撤销、开始或过期可以改变摘要，却没有新会议需要响铃。
    meetingNotice = { notice, start: tip.calendarStart, count: tip.others.length + 1 }
    notice.on('click', () => {
      if (notice === meetingNotice?.notice && meetingVisible()) open('morning')
    })
    notice.on('close', () => {
      if (notice === meetingNotice?.notice) meetingNotice = undefined
    })
    notice.on('failed', () => {
      if (notice !== meetingNotice?.notice) return
      meetingNotice = undefined
      fallback()
    })
    notice.show()
  }
  function broadcast() {
    // 在两个窗口接收快照前只消费一次，单独 read() 不会抢走提示音。投屏或安静时不消费。
    const tip = meetingVisible() ? calendar.tip : undefined
    const fresh = tip && calendar.takeCue()
    const hidden = !state.visible && !panel.isVisible()
    if (fresh) calendarCue++
    if (!tip || !hidden) {
      if (meetingNotice) closeMeetingNotice()
    } else if (!calendar.refreshing) {
      // 新批次正常投递。仅更新已显示的摘要时静默替换，不重新消费提示音，也不复活手动关闭的通知。
      const changed =
        meetingNotice &&
        (meetingNotice.start !== tip.calendarStart || meetingNotice.count !== tip.others.length + 1)
      if (fresh || changed) {
        closeMeetingNotice()
        notifyMeeting(tip)
      }
    }
    for (const win of [pet, panel]) win.webContents.send('state', view(win.webContents))
  }
  // 这里只广播报告摘要和条数，详情等用户点开再读。启动时先建立基线，后续用 ID 区分新投递和旧未读。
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
        !mirrorHidden() &&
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
  // 两个窗口的任务操作和定时检查都从这里更新状态。引用未变就跳过写盘和广播。
  // 保留 previous 用于比较窗口尺寸和可见性，只有对应字段改变时才需要操作原生窗口。
  function commit(action) {
    const next = update(state, action)
    if (next === state) return
    const previous = state
    // 临时动作和晨报暂停计时只保留在内存。其他变化先写临时文件，再改名，避免读到半份 JSON。
    if (!['activity', 'pauseMorning', 'resumeMorning'].includes(action.type)) {
      fs.writeFileSync(file + '.tmp', JSON.stringify(snapshot(next)), { mode: 0o600 })
      fs.renameSync(file + '.tmp', file)
    }
    state = next
    // 不等下一次系统轮询，点「叫醒」、切换活动或关闭自动入睡后两个窗口立即响应。
    if (['activity', 'napMinutes', 'quiet'].includes(action.type)) nap = undefined
    if (state.quiet || !state.developer) {
      clearTimeout(codexTimer)
      codexTip = undefined
    }
    if (state.calendarEnabled !== previous.calendarEnabled)
      calendar.enable(state.calendarEnabled, true)
    if (['dailyOutfit', 'weatherOutfit'].includes(action.type)) checkForecast(Date.now())
    if (state.size !== previous.size) {
      position()
      remember()
    }
    if (state.showInFullScreen !== previous.showInFullScreen) applyFullScreen()
    if (mac && state.hideOnMirror !== previous.hideOnMirror) mirror.enable(state.hideOnMirror)
    if (state.visible !== previous.visible) syncPet()
    broadcast()
    if (!state.visible && !mirrorHidden() && !panel.isVisible() && state.alerts.length) {
      // 隐藏桌宠时，系统通知和小窝按同一顺序显示任务与生活提醒。
      const alert = orderedAlerts(state.alerts)[0]
      if (alert.id === orderedAlerts(previous.alerts)[0]?.id) return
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
    e.returnValue = view(e.sender)
  })
  ipcMain.on('report', (e, id) => {
    try {
      e.returnValue = readReport(inbox, id)
    } catch {
      e.returnValue = null
    }
  })
  ipcMain.handle('weather', (event) => {
    if (event.sender === panel.webContents || event.sender === pet.webContents)
      return queryForecast()
    return null
  })
  ipcMain.on('forecastSource', (event) => {
    if (event.sender === panel.webContents) void shell.openExternal('https://open-meteo.com/')
  })
  // 页面只传报告 ID 和条目序号。重新读取通过校验的报告，保证打开的是这条记录自己的原文地址。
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
  // 只允许小窝主动配置 Hook。桌宠仅能收起自己的气泡或打开本机 Codex 应用。
  ipcMain.handle('codex', async (event, op) => {
    if (event.sender !== panel.webContents && event.sender !== pet.webContents) return 'error'
    if (op === 'dismiss') {
      clearCodex()
      return 'ok'
    }
    if (op === 'open' && (codexTip || (event.sender === panel.webContents && jobs.length)))
      return openCodex()
    if (event.sender !== panel.webContents || !state.developer) return 'off'
    try {
      if (op === 'remove') {
        setup.configure(false)
        stopCodex()
        return 'off'
      }
      if (!['install', 'check', 'test'].includes(op)) return 'error'
      if (op !== 'install' && !setup.installed()) {
        stopCodex()
        return 'off'
      }
      await listenCodex()
      if (!state.developer || !codexListening) return 'off'
      if (op === 'install') setup.configure(true)
      const result = await setup.diagnose(op === 'test')
      pollDesktop()
      return result
    } catch {
      stopCodex('error')
      return 'error'
    }
  })
  const monitor = projectMonitor((committed) => {
    if (quitting || !state.developer) return
    panel.webContents.send('projectChanged')
    if (
      committed &&
      !codexTip &&
      !drag &&
      pet.isVisible() &&
      !state.quiet &&
      !state.alerts.length &&
      !state.morningUntil &&
      (!state.activity || state.activity.name === 'idle')
    )
      pet.webContents.send('gitCommit')
  })
  const syncProjects = () => monitor.sync(state.developer ? (state.projects ?? []) : [])
  // 只接受由本机选择器返回的目录。后续查询、移除和定位只认已添加的路径。
  const inspections = new Map()
  ipcMain.handle('project', async (event, op, folder) => {
    if (event.sender !== panel.webContents) return { error: '仅可在小窝管理项目' }
    try {
      if (op === 'enable' && typeof folder === 'boolean') {
        commit({ type: 'developer', value: folder })
        startCodex()
        await syncProjects()
      } else if (op === 'add' && state.developer) {
        const choice = await dialog.showOpenDialog(panel, {
          title: '选择受信任的 Git 项目根目录',
          buttonLabel: '添加项目',
          properties: ['openDirectory'],
        })
        if (choice.canceled) return {}
        const root = await projectRoot(choice.filePaths[0])
        if (state.projects?.includes(root)) return { error: '这个项目已经添加过了' }
        commit({ type: 'addProject', value: root })
        await syncProjects()
      } else if (!state.projects?.includes(folder)) return { error: '项目已移除' }
      else if (op === 'remove') {
        commit({ type: 'removeProject', value: folder })
        await syncProjects()
      } else if (op === 'reveal') {
        shell.showItemInFolder(folder)
      } else if (op === 'inspect' && state.developer) {
        // 同一项目的手动刷新与定时刷新共享在途请求，避免大仓库反复启动 Git。
        if (!inspections.has(folder))
          inspections.set(
            folder,
            inspectProject(folder).finally(() => inspections.delete(folder)),
          )
        const status = await inspections.get(folder)
        if (state.developer && state.projects?.includes(folder)) return { status }
      }
      return {}
    } catch {
      if (op === 'add') return { error: '无法添加。请选择含 .git 的项目根目录，并确认已安装 Git。' }
      if (op === 'inspect') return { error: '读取失败，请检查项目路径、Git 和文件访问权限。' }
      return { error: '操作失败，请重试' }
    }
  })
  ipcMain.on('action', (event, action) => {
    if (
      [
        'developer',
        'addProject',
        'removeProject',
        'pauseMorning',
        'resumeMorning',
        'showMorning',
      ].includes(action.type)
    )
      return
    if (action.type === 'calendarEnabled' && (!mac || event.sender !== panel.webContents)) return
    if (action.type === 'calendarDismiss' || action.type === 'calendarLater') {
      calendar.acknowledge(action.id, action.type === 'calendarLater')
      return
    }
    if (action.type === 'codexPrivacy' && event.sender !== panel.webContents) return
    if (action.type === 'codexDesktop') {
      if (
        event.sender !== panel.webContents ||
        !state.developer ||
        typeof action.value !== 'boolean'
      )
        return
      commit(action)
      if (action.value) pollDesktop()
      else pauseDesktop(undefined)
      return
    }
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
  // 渲染进程知道鼠标下是狗、气泡还是透明背景，只有主进程能切换系统窗口是否接收点击。
  ipcMain.on('hit', (_, on) => {
    interactive = on
    if (!drag) pet.setIgnoreMouseEvents(!on, { forward: true })
  })
  // 按下时保存鼠标到窗口左上角的偏移。移动时减去它，抓住的位置就不会跳到光标旁边。
  // 拖动中只更新窗口，松手时才保存最终位置，减少频繁的同步磁盘写入。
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
    // 关闭小窝后仍要调度提醒。正常关闭只隐藏窗口，应用真正退出时才放行销毁。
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
  // 两个页面加载时会同步读取第一份状态。先扫描旧报告，首次读取就能得到完整的未读列表。
  refreshInbox(true)
  await Promise.all([panel.loadFile(index), pet.loadFile(index, { hash: 'pet' })])
  startCodex()
  if (mac && state.calendarEnabled) calendar.enable(true)
  if (!startedAtLogin) open()
  if (mac && state.hideOnMirror) mirror.enable(true)
  syncPet()
  app.on('activate', () => open())
  // 投递会改变目录修改时间。平时只比较时间戳，Mac 唤醒后还会主动扫描一次。
  let lastChange = 0
  // 每秒和唤醒时都走这条路径。时钟只负责触发检查，到期判断使用绝对时间，休眠时漏掉几次回调也能补查。
  function tick() {
    const now = Date.now()
    checkForecast(now)
    calendar.tick()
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
    // 先处理到期任务，再判断晨报。这样两个提醒恰好同时到达时，晨报能看见刚入队的任务。
    pollDesktop()
    if (jobs.length) updateWork(work.tick(now))
    // 启动和唤醒后先等最新日历，避免在会议提醒到达前把晨报标记成今天已读。
    const blocked =
      calendar.status === 'loading' ||
      (calendar.refreshing && !state.morningUntil) ||
      !!calendar.tip ||
      mirrorHidden()
    const morning = morningAction(state, now, blocked)
    if (morning) commit({ type: morning })
    checkNap()
  }
  tick()
  const timer = setInterval(tick, 1000)
  void syncProjects()
  const projectTimer = setInterval(() => {
    if (state.developer) void monitor.poll()
  }, 3000)
  // 屏幕坐标和窗口边界都使用逻辑像素，无需再乘 Retina 缩放比。只向桌宠发送相对眼睛的偏移量。
  // 画布贴着窗口底部，眼睛约在画布顶部以下 36% 处，所以纵向从底边回退 64%。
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
  powerMonitor.on('suspend', calendar.suspend)
  powerMonitor.on('resume', mirror.check)
  powerMonitor.on('resume', () => calendar.tick(true))
  powerMonitor.on('resume', tick)
  powerMonitor.on('resume', () => refreshInbox())
  app.on('will-quit', () => {
    closeMeetingNotice()
    calendar.stop()
    mirror.stop()
    clearInterval(timer)
    clearInterval(gazeTimer)
    clearInterval(projectTimer)
    clearTimeout(codexTimer)
    desktop.stop()
    bridge.close()
    void monitor.sync([])
    tray.destroy()
  })
}
