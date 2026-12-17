/**
 * 预加载脚本在页面代码之前运行。contextBridge 把有限的方法暴露为 window.kuro。
 * 查某个按钮的去向时，用这里的频道名在 main.cjs 中找 ipcMain.on 或 ipcMain.handle。
 * 对应的 TypeScript 接口在 src/store.ts 中声明。
 */
const { contextBridge, ipcRenderer: ipc } = require('electron')
contextBridge.exposeInMainWorld('kuro', {
  codex: (op) => ipc.invoke('codex', op),
  project: (op, value) => ipc.invoke('project', op, value),
  onProjectChanged: (fn) => {
    const listen = () => fn()
    ipc.on('projectChanged', listen)
    return () => ipc.off('projectChanged', listen)
  },
  onGitCommit: (fn) => {
    const listen = () => fn()
    ipc.on('gitCommit', listen)
    return () => ipc.off('gitCommit', listen)
  },
  // sendSync 会阻塞当前页面。首次渲染要立即拿到快照，后续更新用 subscribe 接收广播。
  read: () => ipc.sendSync('read'),
  subscribe: (fn) => ipc.on('state', (_, s) => fn(s)),
  action: (a) => ipc.send('action', a),
  page: (p, id) => ipc.send('page', p, id),
  onPage: (fn) => ipc.on('page', (_, p, id) => fn(p, id)),
  report: (id) => ipc.sendSync('report', id),
  // 联网耗时不可预期。invoke 返回 Promise，天气未返回时仍可先显示任务与报告。
  weather: () => ipc.invoke('weather'),
  forecastSource: () => ipc.send('forecastSource'),
  source: (id, index) => ipc.invoke('source', id, index),
  move: (phase) => ipc.send('move', phase),
  menu: () => ipc.send('menu'),
  hit: (on) => ipc.send('hit', on),
  // Puppy 会随页面切换反复挂载。保存监听函数引用，组件卸载时才能精确移除这一次订阅。
  onGaze: (fn) => {
    const listen = (_, x, y) => fn(x, y)
    ipc.on('gaze', listen)
    return () => ipc.off('gaze', listen)
  },
  onPlay: (fn) => ipc.on('play', (_, pose) => fn(pose)),
  play: () => ipc.send('play'),
})
