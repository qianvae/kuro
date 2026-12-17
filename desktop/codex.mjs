/**
 * Codex 联动由两部分组成。安装器只维护自己的 Stop 条目，接收器只处理经过筛选的短消息。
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
  const command = python + ' -I -S ' + quote(script)
  const handler = { type: 'command', command, timeout: 2 }
  function read() {
    let raw
    try {
      if (!fs.lstatSync(config).isFile()) throw new Error('hooks.json 不是普通文件')
      raw = fs.readFileSync(config, 'utf8')
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    const data = raw === undefined ? { hooks: {} } : JSON.parse(raw)
    if (
      !data?.hooks ||
      typeof data.hooks !== 'object' ||
      Array.isArray(data.hooks) ||
      ('Stop' in data.hooks &&
        (!Array.isArray(data.hooks.Stop) ||
          data.hooks.Stop.some((rule) => !Array.isArray(rule?.hooks))))
    )
      throw new Error('无法识别 hooks.json')
    const rules = data.hooks.Stop ?? []
    const installed = rules.some((rule) =>
      rule.hooks.some((item) => isDeepStrictEqual(item, handler)),
    )
    return { data, rules, installed, raw }
  }
  function validScript() {
    return (
      fs.existsSync(script) &&
      fs.lstatSync(script).isFile() &&
      fs.readFileSync(script).equals(source)
    )
  }
  function configure(enable) {
    const { data, rules, installed, raw } = read()
    if (enable) {
      fs.accessSync(python, fs.constants.X_OK)
      if (!installed && rules.some((rule) => rule.hooks.some((item) => item?.command === command)))
        throw new Error('已有自定义同名命令')
      if (!validScript()) writeAtomic(script, source)
      if (installed) return
      data.hooks.Stop = [...rules, { hooks: [handler] }]
    } else {
      if (!installed) return
      data.hooks.Stop = rules.flatMap((rule) => {
        const hooks = rule.hooks.filter((item) => !isDeepStrictEqual(item, handler))
        if (hooks.length === rule.hooks.length) return [rule]
        return hooks.length ? [{ ...rule, hooks }] : []
      })
      if (!data.hooks.Stop.length) delete data.hooks.Stop
    }
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    if (read().raw !== raw) throw new Error('配置已变化')
    writeAtomic(config, JSON.stringify(data, null, 2) + '\n')
  }
  async function diagnose(test = false) {
    const { installed } = read()
    if (!installed) return 'off'
    if (!validScript()) return 'repair'
    // 直接启动同一份脚本验证收发。不能由此推断 Codex 已信任它。
    await run(python, ['-I', '-S', script, test ? '--test' : '--probe'], { timeout: 2500 })
    return 'ready'
  }
  return { folder, socket, script, config, configure, diagnose, installed: () => read().installed }
}

// 一轮可能触发多次 Stop；只把首次送达的摘要交给界面。限制集合大小，退出应用后清空。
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
        if (event.kind === 'test') receive({ test: true, project: '' })
        else if (
          event.kind === 'stop' &&
          typeof event.key === 'string' &&
          /^[a-f0-9]{64}$/.test(event.key) &&
          typeof event.project === 'string' &&
          !event.project.includes('/')
        ) {
          if (!seen.has(event.key)) {
            seen.add(event.key)
            if (seen.size > 512) seen.delete(seen.values().next().value)
            receive({
              test: false,
              project: event.project
                .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '')
                .slice(0, 64),
            })
          }
        } else if (event.kind !== 'probe') return client.destroy()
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
