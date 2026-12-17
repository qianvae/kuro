import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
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
  const next = { ...old, codexTip: { at: 1, project: 'Kuro', test: false } }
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
  assert.deepEqual(events[1], { test: false, project: '小窝' })
  assert.equal(events.length, 2)
  setup.configure(false)
  assert.deepEqual(JSON.parse(readFileSync(setup.config)), existing)
  assert.equal(await setup.diagnose(), 'off')
})

test('配置损坏时保持原样，绝不覆盖普通文件或自动写入其他设置', async () => {
  const setup = fixture()
  writeFileSync(setup.config, 'oops')
  assert.throws(() => setup.configure(true))
  assert.equal(readFileSync(setup.config, 'utf8'), 'oops')
  assert.equal(existsSync(setup.script), false)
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
