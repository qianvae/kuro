import test from 'node:test'
import assert from 'node:assert/strict'
import { mirrorMonitor } from '../desktop/display.mjs'
import { initial, newCue, update, snapshot } from '../desktop/state.mjs'

test('全屏和镜像分别保存，拒绝字符串开关，镜像期间任务仍入队但不响铃', () => {
  const state = initial()
  assert.equal(state.showInFullScreen, true)
  assert.equal(state.hideOnMirror, false)
  for (const type of ['showInFullScreen', 'hideOnMirror']) {
    assert.equal(update(state, { type, value: 'false' }), state)
  }
  const full = update(state, { type: 'showInFullScreen', value: false })
  const hidden = update(full, { type: 'hideOnMirror', value: true })
  assert.equal(snapshot(hidden).hideOnMirror, true)
  assert.equal(snapshot(hidden).showInFullScreen, false)
  assert.equal(snapshot(hidden).visible, true)
  const added = update(
    hidden,
    { type: 'add', id: 'later', value: { title: '待办', due: 15000 } },
    1000,
  )
  const due = update(added, { type: 'tick' }, 16000)
  assert.equal(newCue(added, due), 'task')
  const muted = { ...due, mirrorHidden: true }
  assert.equal(newCue(added, muted), undefined)
  assert.equal(newCue(muted, due), undefined)
})

test('切屏事件合并，迟到的查询不能重新显示桌宠，关闭功能后停止补查', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const results = []
  const pending = []
  const monitor = mirrorMonitor(
    (value) => results.push(value),
    () => new Promise((resolve) => pending.push(resolve)),
  )
  monitor.check()
  assert.deepEqual(results, [])
  monitor.enable(true)
  monitor.check()
  t.mock.timers.tick(250)
  assert.equal(pending.length, 1)
  monitor.check()
  t.mock.timers.tick(250)
  pending[1]('mirrored')
  await Promise.resolve()
  pending[0]('clear')
  await Promise.resolve()
  assert.equal(results.at(-1), 'mirrored')
  t.mock.timers.tick(15000)
  assert.equal(pending.length, 3)
  monitor.enable(false)
  pending[2]('mirrored')
  await Promise.resolve()
  t.mock.timers.tick(60000)
  assert.equal(results.at(-1), 'off')
  assert.equal(pending.length, 3)
})

test('镜像检测失败后会重试，恢复后继续补查，退出时取消定时器', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const results = []
  const responses = ['error', 'clear', 'mirrored']
  const monitor = mirrorMonitor(
    (value) => results.push(value),
    async () => responses.shift(),
  )
  monitor.enable(true)
  for (const ms of [250, 3000, 15000]) {
    t.mock.timers.tick(ms)
    await Promise.resolve()
  }
  monitor.stop()
  t.mock.timers.tick(60000)
  await Promise.resolve()
  assert.deepEqual(results, ['checking', 'error', 'clear', 'mirrored'])
})
