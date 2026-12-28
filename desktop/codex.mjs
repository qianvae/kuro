/**
 * Codex 联动由两部分组成。安装器只维护自己的命令条目，接收器只处理经过筛选的短消息。
 * 模块不依赖 Electron，测试可以在临时目录中启动真正的 Python 脚本和 Unix 套接字。
 */
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { isDeepStrictEqual, promisify } from 'node:util'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { homedir } from 'node:os'
import * as fs from 'node:fs'

const run = promisify(execFile)
const python = '/usr/bin/python3'
// 由 Codex 启动时工作目录是用户的仓库。隔离 Python 搜索路径，脚本路径按 shell 单引号转义。
const quote = (path) => "'" + path.replaceAll("'", "'\\''") + "'"
const source = fs.readFileSync(new URL('./codex-stop.py', import.meta.url))
const version = createHash('sha256').update(source).digest('hex').slice(0, 12)

const activitySource = fs.readFileSync(new URL('./codex-activity.py', import.meta.url))
const activityVersion = createHash('sha256').update(activitySource).digest('hex').slice(0, 12)
const activityNames = [
  'UserPromptSubmit',
  'PermissionRequest',
  'PostToolUse',
  'Interrupt',
  'SessionEnd',
]

function writeAtomic(file, data) {
  const temp = file + '.' + randomUUID()
  fs.writeFileSync(temp, data, { mode: 0o600, flag: 'wx' })
  try {
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

export function codexSetup(dir, home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  const folder = join(dir, 'codex')
  const socket = join(folder, 'bridge.sock')
  const script = join(folder, 'kuro-stop-' + version + '.py')
  const config = join(home, 'hooks.json')
  // 将脚本内容指纹放进命令，未来修改脚本后由 Codex 重新要求用户审阅。
  // 旧 Stop 命令原样保留。新增事件使用独立脚本，老用户可以只启用原有的回复提醒。
  const activity = join(folder, 'kuro-activity-' + activityVersion + '.py')
  const command = (file) => ({
    type: 'command',
    command: python + ' -I -S ' + quote(file),
    timeout: 2,
  })
  const handlers = [
    ['Stop', command(script)],
    ...activityNames.map((name) => [name, command(activity)]),
  ]
  function read() {
    let raw
    try {
      if (!fs.lstatSync(config).isFile()) throw new Error('hooks.json 不是普通文件')
      raw = fs.readFileSync(config, 'utf8')
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    const data = raw === undefined ? { hooks: {} } : JSON.parse(raw)
    if (!data?.hooks || typeof data.hooks !== 'object' || Array.isArray(data.hooks))
      throw new Error('无法识别 hooks.json')
    const entries = handlers.map(([name, handler]) => {
      const rules = name in data.hooks ? data.hooks[name] : []
      if (!Array.isArray(rules) || rules.some((rule) => !Array.isArray(rule?.hooks)))
        throw new Error('无法识别事件配置')
      const installed = rules.some((rule) =>
        rule.hooks.some((item) => isDeepStrictEqual(item, handler)),
      )
      return { name, handler, rules, installed }
    })
    return { data, entries, raw, installed: entries.some((e) => e.installed) }
  }
  function validScript(file, bytes) {
    return fs.existsSync(file) && fs.lstatSync(file).isFile() && fs.readFileSync(file).equals(bytes)
  }
  function configure(enable) {
    const { data, entries, raw } = read()
    let changed = false
    for (const { name, handler, rules, installed } of entries) {
      if (installed === enable) continue
      changed = true
      if (enable) {
        if (rules.some((rule) => rule.hooks.some((item) => item?.command === handler.command)))
          throw new Error('已有自定义同名命令')
        data.hooks[name] = [...rules, { hooks: [handler] }]
      } else {
        data.hooks[name] = rules.flatMap((rule) => {
          const hooks = rule.hooks.filter((item) => !isDeepStrictEqual(item, handler))
          if (hooks.length === rule.hooks.length) return [rule]
          return hooks.length ? [{ ...rule, hooks }] : []
        })
        if (!data.hooks[name].length) delete data.hooks[name]
      }
    }
    if (enable) {
      fs.accessSync(python, fs.constants.X_OK)
      if (!validScript(script, source)) writeAtomic(script, source)
      if (!validScript(activity, activitySource)) writeAtomic(activity, activitySource)
    }
    if (!changed) return
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    if (read().raw !== raw) throw new Error('配置已变化')
    writeAtomic(config, JSON.stringify(data, null, 2) + '\n')
  }
  // 有残留配置时必须允许用户解除联动，但只有完整配置可以开启数据库查询。
  // 单独保留旧 Stop 仍可接收回复。部分活动事件缺失时，引导用户修复配置。
  // 在同一份配置快照中分别检查 Stop 和完整联动。活动条目缺失时，
  // 仍可处理原始 Stop 脚本送达的完成消息，但绝不据此开启桌面数据库。
  function inspect() {
    const { installed, entries } = read()
    if (!installed) return { mode: 'off', stopReady: false }
    if (!entries[0].installed || !validScript(script, source))
      return { mode: 'repair', stopReady: false }
    if (!entries.slice(1).some((e) => e.installed)) return { mode: 'basic', stopReady: true }
    const complete = entries.every((e) => e.installed) && validScript(activity, activitySource)
    return { mode: complete ? 'ready' : 'repair', stopReady: true }
  }
  const status = () => inspect().mode
  async function diagnose(test = false) {
    const mode = status()
    if (mode !== 'ready' && mode !== 'basic') return mode
    // 直接启动同一份脚本验证收发。不能由此推断 Codex 已信任它。
    await run(python, ['-I', '-S', script, test ? '--test' : '--probe'], { timeout: 2500 })
    return mode
  }
  return {
    folder,
    socket,
    script,
    activity,
    config,
    configure,
    inspect,
    status,
    diagnose,
    installed: () => read().installed,
  }
}

// 无论本地客户端传入什么，都只接受已知事件、摘要和短目录名。
function decode(event) {
  const { kind, key, session, project = '' } = event
  const digest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
  if (!['start', 'progress', 'request', 'stop', 'interrupt', 'end'].includes(kind)) return
  if (kind !== 'end' && !digest(key)) return
  if (kind !== 'stop' && !digest(session)) return
  if (typeof project !== 'string' || project.includes('/')) return
  return {
    kind,
    key: kind === 'end' ? undefined : key,
    session: kind === 'stop' ? undefined : session,
    project: project.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 64),
  }
}

export function codexReceiver(setup, receive) {
  const seen = new Set()
  const server = createServer((client) => {
    let text = ''
    client.setTimeout(1000, () => client.destroy())
    client.on('error', () => client.destroy())
    client.setEncoding('utf8')
    client.on('data', (chunk) => {
      text += chunk
      if (text.length > 2048) return client.destroy()
      if (!text.includes('\n')) return
      client.pause()
      try {
        const event = JSON.parse(text)
        if (event.kind === 'test') {
          if (receive({ test: true, project: '' }) === false) return client.end('ignored')
        } else if (event.kind !== 'probe') {
          const message = decode(event)
          if (!message) return client.destroy()
          if (message.kind !== 'stop' || !seen.has(message.key)) {
            // 回调显式返回 false 或抛错表示未接收，允许修复配置后重投同一轮。
            if (receive(message) === false) return client.end('ignored')
            if (message.kind === 'stop') {
              seen.add(message.key)
              if (seen.size > 512) seen.delete(seen.values().next().value)
            }
          }
        }
        client.end('ok')
      } catch {
        client.destroy()
      }
    })
  })
  async function start() {
    fs.mkdirSync(setup.folder, { recursive: true, mode: 0o700 })
    const dir = fs.lstatSync(setup.folder)
    if (!dir.isDirectory() || dir.uid !== process.getuid() || dir.mode & 0o077)
      throw new Error('目录权限异常')
    if (Buffer.byteLength(setup.socket) > 103) throw new Error('套接字路径过长')
    // Kuro 已持有该数据目录的单实例锁。只清理崩溃后遗留的 socket，保留任何同名普通文件。
    if (fs.existsSync(setup.socket)) {
      if (!fs.lstatSync(setup.socket).isSocket()) throw new Error('路径已占用')
      fs.unlinkSync(setup.socket)
    }
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(setup.socket, resolve)
    })
  }
  return { start, close: () => server.close() }
}
