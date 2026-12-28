import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { codexReceiver, codexSetup } from '../desktop/codex.mjs'
import { initial, newCue } from '../desktop/state.mjs'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "kuro's test-"))
  return codexSetup(dir, dir)
}

test('同一条气泡只响一次，并遵守提示音开关和安静陪伴', () => {
  const old = initial()
  const next = { ...old, codexTip: { serial: 1, project: 'Kuro', test: false } }
  assert.equal(newCue(old, next), 'mail')
  assert.equal(newCue(next, { ...next }), undefined)
  assert.equal(newCue(old, { ...next, sound: false }), undefined)
  assert.equal(newCue(old, { ...next, quiet: true }), undefined)
})

test('安装和解除只改大壮的 Stop，保留自定义命令和其他事件', async (t) => {
  const setup = fixture()
  const events = []
  const receiver = codexReceiver(setup, (e) => events.push(e))
  await receiver.start()
  t.after(() => receiver.close())
  const existing = {
    description: 'custom',
    hooks: { SessionStart: [], Stop: [{ hooks: [{ type: 'command', command: 'true' }] }] },
  }
  writeFileSync(setup.config, JSON.stringify(existing))
  setup.configure(true)
  setup.configure(true)
  const config = JSON.parse(readFileSync(setup.config))
  assert.equal(config.hooks.Stop.length, 2)
  assert.equal(await setup.diagnose(), 'ready')
  assert.deepEqual(events, [])
  assert.equal(await setup.diagnose(true), 'ready')
  assert.deepEqual(events, [{ test: true, project: '' }])
  const send = (input) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        '/bin/sh',
        ['-c', config.hooks.Stop[1].hooks[0].command],
        (err, out, stderr) => (err ? reject(err) : resolve(out + stderr)),
      )
      child.stdin.end(input)
    })
  const event = JSON.stringify({
    hook_event_name: 'Stop',
    session_id: 'hidden',
    turn_id: 'id',
    cwd: '/private/小窝',
    last_assistant_message: '不应发送',
  })
  assert.equal(await send(event), '')
  await send(event)
  await send(event.replace('Stop', 'Interrupt'))
  await send('bad json')
  assert.equal(events[1].kind, 'stop')
  assert.equal(events[1].project, '小窝')
  assert.match(events[1].key, /^[a-f0-9]{64}$/)
  assert.equal(events.length, 2)
  setup.configure(false)
  assert.deepEqual(JSON.parse(readFileSync(setup.config)), existing)
  assert.equal(await setup.diagnose(), 'off')
})

test('同步权限需要六个完整条目和原始脚本，独立 Stop 只允许基础提醒', async () => {
  const setup = fixture()
  assert.equal(setup.status(), 'off')
  mkdirSync(setup.folder, { mode: 0o700 })
  setup.configure(true)
  assert.equal(setup.status(), 'ready')
  const { hooks } = JSON.parse(readFileSync(setup.config, 'utf8'))
  for (const key of Object.keys(hooks)) {
    const partial = { ...hooks }
    delete partial[key]
    writeFileSync(setup.config, JSON.stringify({ hooks: partial }))
    assert.equal(await setup.diagnose(), 'repair')
    assert.equal(setup.inspect().stopReady, key !== 'Stop')
  }
  writeFileSync(setup.config, JSON.stringify({ hooks: { Stop: hooks.Stop } }))
  assert.equal(setup.status(), 'basic')
  setup.configure(true)
  writeFileSync(setup.activity, '# 模拟脚本被替换')
  assert.equal(setup.status(), 'repair')
  setup.configure(true)
  assert.equal(setup.status(), 'ready')
})

test('配置损坏时保持原样，绝不覆盖普通文件或自动写入其他设置', async () => {
  const setup = fixture()
  writeFileSync(setup.config, 'oops')
  assert.throws(() => setup.configure(true))
  assert.equal(readFileSync(setup.config, 'utf8'), 'oops')
  assert.equal(existsSync(setup.script), false)
})

test('Stop 被拒绝后可以重投，成功后只接收一次', async (t) => {
  const setup = fixture()
  let attempts = 0
  const receiver = codexReceiver(setup, () => ++attempts > 1)
  await receiver.start()
  t.after(() => receiver.close())
  setup.configure(true)
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve, reject) => {
      const child = execFile('/usr/bin/python3', ['-I', '-S', setup.script], (err) =>
        err ? reject(err) : resolve(),
      )
      child.stdin.end(
        JSON.stringify({ hook_event_name: 'Stop', session_id: 'demo', turn_id: 'one' }),
      )
    })
  }
  assert.equal(attempts, 2)
})

test('大壮不在线时，Stop 仍然安静退出', async () => {
  const setup = fixture()
  const receiver = codexReceiver(setup, () => {})
  await receiver.start()
  setup.configure(true)
  receiver.close()
  await new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/python3', ['-I', '-S', setup.script], (err, out, stderr) =>
      err ? reject(err) : resolve(out + stderr),
    )
    child.stdin.end(JSON.stringify({ hook_event_name: 'Stop', session_id: 'a', turn_id: 'b' }))
  }).then((out) => assert.equal(out, ''))
})

import { codexTasks } from '../desktop/codex-tasks.mjs'

test('关闭同步保留纯 Hook 任务，失去跟踪时收起工作状态，迟到的完成事件仍能提醒', () => {
  const work = codexTasks()
  work.accept({ kind: 'start', key: 'cli', project: 'sample' }, 1)
  work.accept({ kind: 'start', key: 'desktop', desktop: true }, 1)
  work.removeUntracked()
  assert.equal(work.list().length, 1)
  assert.equal(work.list()[0].project, 'sample')
  work.removeUntracked(true)
  assert.deepEqual(work.list(), [])
  const stop = { kind: 'stop', key: 'cli', project: 'sample' }
  assert.equal(work.accept(stop, 2).project, 'sample')
  assert.equal(work.accept(stop, 3), false)
})

test('并行轮次独立计时，授权事件后长时间无进展也保持工作，完成只通知一次', () => {
  const work = codexTasks()
  const one = { key: 'a', project: '同名', session: 's1' }
  const two = { key: 'b', project: '同名', session: 's2' }
  const send = (item, kind, now) => work.accept({ ...item, kind }, now)
  send(one, 'start', 100)
  send(two, 'start', 300)
  send(one, 'request', 400)
  send(one, 'progress', 500)
  assert.equal(work.tick(4500), false)
  send(two, 'request', 5000)
  assert.equal(work.tick(8999), false)
  assert.equal(work.tick(9000), false)
  assert.equal(work.tick(9500), false)
  assert.deepEqual(
    work.list().map((r) => r.status),
    ['running', 'running'],
  )
  assert.equal(send(one, 'stop', 10100).duration, 10000)
  assert.equal(send(one, 'start', 10500), false)
  assert.equal(send(one, 'stop', 11000), false)
  send(two, 'progress', 12000)
  assert.equal(work.list()[0].status, 'running')
  send(two, 'interrupt', 12300)
  assert.equal(send(two, 'stop', 12700), false)
  assert.equal(work.list().length, 1)
  work.tick(2000000)
  assert.deepEqual(work.list(), [])
})
test('孤立或迟到的授权事件不创建任务，桌面同步后静默思考不触发确认', () => {
  const work = codexTasks()
  const turn = { key: 'a', project: 'Desk', session: 's' }
  const request = { ...turn, kind: 'request' }
  assert.equal(work.accept(request, 0), false)
  assert.deepEqual(work.list(), [])
  work.accept({ ...turn, kind: 'start', desktop: true }, 1000)
  work.accept(request, 2000)
  work.accept(request, 3000)
  for (const time of [6000, 7000, 60000, 3600000]) {
    assert.equal(work.tick(time), false)
    assert.equal(work.list()[0].status, 'running')
  }
  const stopped = work.accept({ ...turn, kind: 'stop' }, 3601000)
  assert.equal(stopped.duration, 3600000)
  assert.equal(work.accept(request, 3602000), false)
  assert.equal(work.tick(3610000), false)
  assert.equal(work.list()[0].status, 'replied')
})

test('会话结束只清理自己的活动任务，丢失开始时刻不虚构耗时', () => {
  const work = codexTasks()
  work.accept({ kind: 'start', key: '1', session: 's' }, 0)
  work.accept({ kind: 'start', key: '2', session: 's2' }, 0)
  work.accept({ kind: 'end', session: 's' }, 5)
  assert.equal(work.list().length, 1)
  assert.equal(work.accept({ kind: 'stop', key: '3' }, 10).duration, undefined)
  work.tick(7200000)
  assert.deepEqual(work.list(), [])
})

test('从旧版升级保留 Stop，五个事件不泄露原始输入，解除后保留无关命令', async (t) => {
  const setup = fixture()
  const events = []
  const receiver = codexReceiver(setup, (event) => events.push(event))
  await receiver.start()
  t.after(() => receiver.close())
  setup.configure(true)
  const config = JSON.parse(readFileSync(setup.config))
  const old = {
    hooks: {
      Stop: config.hooks.Stop,
      PostToolUse: [{ hooks: [{ type: 'command', command: 'true' }] }],
    },
  }
  writeFileSync(setup.config, JSON.stringify(old))
  assert.equal(await setup.diagnose(), 'basic')
  setup.configure(true)
  const { hooks } = JSON.parse(readFileSync(setup.config))
  assert.deepEqual(hooks.Stop, old.hooks.Stop)
  for (const name of [
    'UserPromptSubmit',
    'PermissionRequest',
    'PostToolUse',
    'Interrupt',
    'SessionEnd',
    'Stop',
  ]) {
    await new Promise((resolve, reject) => {
      const child = execFile(
        '/bin/sh',
        ['-c', hooks[name].at(-1).hooks[0].command],
        (err, out, stderr) => (err ? reject(err) : resolve(out + stderr)),
      )
      child.stdin.end(
        JSON.stringify({
          hook_event_name: name,
          session_id: 'secret-session',
          turn_id: name === 'SessionEnd' ? undefined : 'secret-turn',
          cwd: '/secret-dir/项目',
          prompt: 'secret',
          tool_input: { command: 'secret' },
          tool_response: 'secret',
        }),
      )
    }).then((out) => assert.equal(out, ''))
  }
  assert.deepEqual(
    events.map((e) => e.kind),
    ['start', 'request', 'progress', 'interrupt', 'end', 'stop'],
  )
  assert.equal(events[0].key, events[5].key)
  assert.equal(events[0].session, events[4].session)
  assert.doesNotMatch(JSON.stringify(events), /secret/)
  setup.configure(false)
  assert.deepEqual(JSON.parse(readFileSync(setup.config)).hooks, {
    PostToolUse: old.hooks.PostToolUse,
  })
})
