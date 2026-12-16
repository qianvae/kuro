const { contextBridge, ipcRenderer: ipc } = require('electron')
contextBridge.exposeInMainWorld('kuro', {
  read: () => ipc.sendSync('read'),
  subscribe: (fn) => ipc.on('state', (_, s) => fn(s)),
  action: (a) => ipc.send('action', a),
  page: (p, id) => ipc.send('page', p, id),
  onPage: (fn) => ipc.on('page', (_, p, id) => fn(p, id)),
  report: (id) => ipc.sendSync('report', id),
  weather: () => ipc.invoke('weather'),
  forecastSource: () => ipc.send('forecastSource'),
  source: (id, index) => ipc.invoke('source', id, index),
  move: (phase) => ipc.send('move', phase),
  menu: () => ipc.send('menu'),
  hit: (on) => ipc.send('hit', on),
  onGaze: (fn) => {
    const listen = (_, x, y) => fn(x, y)
    ipc.on('gaze', listen)
    return () => ipc.off('gaze', listen)
  },
  onPlay: (fn) => ipc.on('play', (_, pose) => fn(pose)),
  play: () => ipc.send('play'),
})
