/**
 * 开发者模式只处理用户选择的本地 Git 工作树。页面需要文件统计时才执行 status，
 * 后台仅轮询各工作树自己的 HEAD 日志元数据。轮询状态和庆祝记录只留在内存。
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

const run = promisify(execFile)
// 避免从启动 Kuro 的终端继承 GIT_DIR、GIT_INDEX_FILE 等覆盖项。
// 固定 Git 和参数，不拼 shell 命令。显式指定 .git，项目移走后也不会误读上级仓库。
async function git(cwd, ...args) {
  const { stdout } = await run(
    '/usr/bin/git',
    [
      '--no-optional-locks',
      '--git-dir=.git',
      '--work-tree=.',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'log.showSignature=false',
      ...args,
    ],
    {
      cwd,
      env: {
        HOME: process.env.HOME,
        PATH: '/usr/bin:/bin',
        LC_ALL: 'C',
        GIT_TERMINAL_PROMPT: '0',
        GIT_NO_LAZY_FETCH: '1',
        GIT_ALLOW_PROTOCOL: '',
      },
      timeout: 8000,
      maxBuffer: 4 * 1024 * 1024,
    },
  )
  return stdout
}

export async function projectRoot(folder) {
  const root = await realpath(folder)
  if ((await git(root, 'rev-parse', '--is-bare-repository')).trim() !== 'false')
    throw new Error('需要 Git 工作树')
  return root
}

// -z 以 NUL 分隔记录，文件名中的换行不会被算成另一个文件。类型 2 的重命名多占一个原路径。
export function parseStatus(output) {
  const records = output.split('\0')
  const result = {
    changed: 0,
    conflicts: 0,
    branch: '',
    oid: '',
    upstream: '',
    ahead: null,
    behind: null,
  }
  for (let i = 0; i < records.length; i++) {
    const row = records[i]
    if (row.startsWith('# branch.head ')) result.branch = row.slice(14)
    else if (row.startsWith('# branch.oid ')) result.oid = row.slice(13)
    else if (row.startsWith('# branch.upstream ')) result.upstream = row.slice(18)
    else if (row.startsWith('# branch.ab ')) {
      const counts = /^# branch\.ab \+(\d+) -(\d+)$/.exec(row)
      if (counts) {
        result.ahead = Number(counts[1])
        result.behind = Number(counts[2])
      }
    } else if (/^[12u?] /.test(row)) {
      result.changed++
      if (row[0] === 'u') result.conflicts++
      if (row[0] === '2') i++
    }
  }
  if (result.oid === '(initial)') result.oid = ''
  if (result.branch === '(detached)') result.branch = '分离 HEAD'
  return result
}

export async function inspectProject(folder) {
  const status = parseStatus(
    await git(
      folder,
      'status',
      '--porcelain=v2',
      '--branch',
      '-z',
      '--untracked-files=all',
      '--ignore-submodules=dirty',
      '--ahead-behind',
    ),
  )
  // 按刚才的提交号向前取五条，避免查询中途切换分支造成错配。只返回短标题、时间和提交号。
  const history = []
  if (status.oid) {
    const log = await git(folder, 'log', '-5', '-z', '--format=%H%x00%ct%x00%s', status.oid, '--')
    const fields = log.split('\0')
    for (let i = 0; i + 2 < fields.length; i += 3)
      history.push({
        oid: fields[i],
        time: Number(fields[i + 1]) * 1000,
        subject: fields[i + 2].slice(0, 180),
      })
  }
  return { ...status, history }
}

// 使用 Git 自己解析实际日志位置，兼容 .git 为文件的 linked worktree。
// 首次提交前日志可能不存在。目录暂时失联与空仓库不同，恢复后应重新建立基线。
async function logStamp(file) {
  try {
    const s = await stat(file, { bigint: true })
    return s.ino + ':' + s.size + ':' + s.mtimeNs
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing'
    throw error
  }
}

export function projectMonitor(onChange) {
  const watched = new Map()
  let running = false
  async function check(folder, entry) {
    if (!entry.file) {
      // 丢失的项目不需要反复拉起 Git 进程。
      await stat(resolve(folder, '.git'))
      const path = await git(folder, 'rev-parse', '--git-path', 'logs/HEAD')
      entry.file = resolve(folder, path.replace(/\n$/, ''))
    }
    const next = await logStamp(entry.file)
    const previous = entry.stamp
    entry.stamp = next
    if (previous === next) return
    if (next === 'missing') {
      // 初次提交前只有 .git。若整个仓库都离线，重连时按首次添加处理。
      await stat(resolve(folder, '.git'))
      if (previous !== undefined && watched.get(folder) === entry) onChange(false)
      return
    }
    // 日志变化也可能是 checkout、pull 或 reset。只认最后一条由 Git 标为 commit 的动作，
    // 同一个轮询间隔内多次提交合并为一次。老任务返回时再次确认项目仍在监控中。
    const record = await git(folder, 'reflog', 'show', '-1', '--format=%H%x00%gs', 'HEAD')
    const [oid, action = ''] = record.split('\0')
    const changed = oid && oid !== entry.oid
    entry.oid = oid
    if (previous !== undefined && watched.get(folder) === entry)
      onChange(Boolean(changed) && /^commit(?: \((?:initial|amend)\))?:/.test(action))
  }
  async function poll() {
    if (running) return
    running = true
    try {
      for (const [folder, entry] of watched) {
        try {
          await check(folder, entry)
        } catch {
          // 项目可能被移动或磁盘被弹出。短暂失败不影响其他项目，也不补播旧提交。
          entry.file = undefined
          entry.stamp = undefined
        }
      }
    } finally {
      running = false
    }
  }
  function sync(paths) {
    for (const path of watched.keys()) if (!paths.includes(path)) watched.delete(path)
    for (const path of paths) if (!watched.has(path)) watched.set(path, {})
    return poll()
  }
  return { sync, poll }
}
