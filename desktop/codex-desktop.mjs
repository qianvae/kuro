/**
 * Codex 桌面端可能已经在添加 Hook 前加载了对话。独立线程只读两张表的状态字段，
 * 查询和去重都在本机完成。主进程拿不到完整工作目录、原始会话编号或消息内容。
 */
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createRequire } from 'node:module'
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads'

const require = createRequire(import.meta.url)
const digest = (text) => createHash('sha256').update(text).digest('hex')
const activeWindow = 2 * 60 * 60
const overlap = 30

// 现有 Python Hook 使用 json.dumps([session_id, turn_id])，逗号后有一个空格。
// Codex 的编号是 ASCII。保持序列化逐字节一致，才能让两个通道命中同一个任务。
function identity(thread, turn) {
  return {
    session: digest(JSON.stringify(thread)),
    key: digest('[' + JSON.stringify(thread) + ', ' + JSON.stringify(turn) + ']'),
  }
}

function open(file, table, sql) {
  // 延迟加载，SQLite 不可用时仍允许原来的 Hook 联动。
  const { DatabaseSync } = require('node:sqlite')
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false })
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF')
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))
      throw new Error('不支持的本地表')
    return { db, query: db.prepare(sql), version: db.prepare('PRAGMA data_version') }
  } catch (error) {
    db.close()
    throw error
  }
}

export function desktopReader(home) {
  const files = ['state_5.sqlite', 'thread_history_1.sqlite'].map((name) => join(home, name))
  let state, history, fileIds, version, lastRead
  let previous = new Map()
  let first = true
  function close() {
    state?.db.close()
    history?.db.close()
    state = history = fileIds = version = undefined
  }
  function poll(ms) {
    const now = Math.floor(ms / 1000)
    try {
      const ids = files
        .map((file) => {
          const stat = lstatSync(file)
          if (!stat.isFile()) throw new Error('路径不是普通文件')
          return stat.dev + ':' + stat.ino
        })
        .join('/')
      if (ids !== fileIds) {
        close()
        // 排除后台审批、子代理、归档会话和 CLI。只按最近更新的桌面用户会话查轮次索引。
        state = open(
          files[0],
          'threads',
          `
          SELECT id, cwd, thread_source FROM threads
          WHERE archived=0 AND originator='Codex Desktop' AND source='vscode'
            AND (thread_source IN ('user','agent_created_thread') OR thread_source IS NULL) AND updated_at>=?
          ORDER BY updated_at DESC LIMIT 256`,
        )
        // 由桌面端工具新建的对话，首轮可以没有用户消息编号。仍按该轮自己的 turn_id
        // 去重，不能用指向发起方的 root_turn_id，否则两个真实窗口会被合成同一任务。
        history = open(
          files[1],
          'thread_turns',
          `
          SELECT turn_id, status, started_at, completed_at FROM thread_turns
          WHERE thread_id=? AND (first_user_item_id IS NOT NULL OR ?=1) AND
            ((status='inProgress' AND started_at>=?) OR
             (status IN ('completed','interrupted','failed') AND completed_at>=?))`,
        )
        fileIds = ids
      }
      // 两个只读连接均在后台线程。库没有变化时跳过查询，定期重算过期时间。
      const stamp = state.version.get().data_version + '/' + history.version.get().data_version
      if (version === stamp && now - lastRead < overlap) return { status: 'ready', events: [] }
      const next = new Map()
      const events = []
      for (const { id, cwd, thread_source } of state.query.all(now - activeWindow)) {
        if (typeof id !== 'string' || !id || typeof cwd !== 'string') continue
        const project = basename(cwd)
          .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '')
          .slice(0, 64)
        for (const row of history.query.all(
          id,
          Number(thread_source === 'agent_created_thread'),
          now - activeWindow,
          now - overlap,
        )) {
          if (typeof row.turn_id !== 'string' || !row.turn_id) continue
          const { session, key } = identity(id, row.turn_id)
          const active = row.status === 'inProgress'
          const prior = previous.get(key)
          next.set(key, active)
          if (prior === active || prior === false) continue
          // 首次启动仅恢复仍在执行的任务，不重播历史回复。两次轮询之间结束的短任务也要提醒。
          if (!active && first) continue
          const started = Number.isSafeInteger(row.started_at) ? row.started_at * 1000 : undefined
          const kind = active ? 'start' : row.status === 'completed' ? 'stop' : 'interrupt'
          events.push({
            kind,
            session,
            key,
            project,
            started,
            finished: active ? undefined : row.completed_at * 1000,
            desktop: true,
          })
        }
      }
      // 归档、删除、过期或休眠后丢失的活动轮次静默收起。
      for (const [key, active] of previous) {
        if (active && !next.has(key)) events.push({ kind: 'interrupt', key, desktop: true })
      }
      previous = next
      first = false
      version = stamp
      lastRead = now
      return { status: 'ready', events }
    } catch (error) {
      close()
      return { status: error.code === 'ENOENT' ? 'missing' : 'unavailable', events: [] }
    }
  }
  return { poll, close }
}

if (!isMainThread && workerData?.kuroDesktop) {
  const reader = desktopReader(workerData.home)
  parentPort.on('message', () => parentPort.postMessage(reader.poll(Date.now())))
  parentPort.on('close', () => reader.close())
}

// 复用主进程每秒一次的时钟。查询未返回时不再排队，关闭后丢弃所有迟到的消息。
export function desktopMonitor(home, receive) {
  let worker,
    busy = false,
    retryAt = 0
  function stop() {
    const old = worker
    worker = undefined
    busy = false
    retryAt = 0
    if (old) void old.terminate()
  }
  function poll() {
    if (busy || Date.now() < retryAt) return
    if (!worker) {
      const current = new Worker(new URL(import.meta.url), {
        workerData: { kuroDesktop: true, home },
      })
      worker = current
      current.on('message', (data) => {
        if (current !== worker) return
        busy = false
        receive(data)
      })
      function failed() {
        if (current !== worker) return
        stop()
        retryAt = Date.now() + 30000
        receive({ status: 'unavailable', events: [] })
      }
      current.once('error', failed)
      current.once('exit', failed)
    }
    busy = true
    worker.postMessage('poll')
  }
  return { poll, stop }
}
