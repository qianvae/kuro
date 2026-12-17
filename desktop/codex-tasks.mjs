// 一个轮次对应一个任务。窗口只拿本次启动的编号，不拿会话摘要。时间统一用毫秒。
// PermissionRequest 发生在真正的审批之前，等 4 秒仍没看到进展，才提示用户检查 Codex。
export function codexTasks() {
  const tasks = new Map()
  const ended = new Set()
  let serial = 0
  const priority = { waiting: 0, running: 1, replied: 2 }
  function list() {
    return [...tasks.values()]
      .map(({ id, project, status, started, finished, desktop }) => ({
        desktop,
        id,
        project,
        status,
        started,
        finished,
      }))
      .sort((a, b) => priority[a.status] - priority[b.status] || b.id - a.id)
  }
  function finish(key) {
    ended.add(key)
    if (ended.size > 512) ended.delete(ended.values().next().value)
  }
  function accept({ kind, session, key, project, desktop, started, finished }, now) {
    if (kind === 'end') {
      let changed = false
      for (const [id, row] of tasks) {
        if (row.session === session && row.status !== 'replied') {
          finish(id)
          tasks.delete(id)
          changed = true
        }
      }
      return changed
    }
    const row = tasks.get(key)
    // Hook 和本地状态可能按任意顺序到达。迟到的状态只补充来源和时间，不触发第二次声音。
    if (ended.has(key)) {
      if (desktop && row && !row.desktop && kind === 'stop') {
        row.desktop = true
        row.started ??= started
        return true
      }
      return false
    }
    if (kind === 'interrupt') {
      finish(key)
      return tasks.delete(key)
    }
    if (kind === 'progress') {
      if (!row) return false
      row.updated = now
      row.pending = undefined
      if (row.status !== 'waiting') return false
      row.status = 'running'
      return true
    }
    const task = row ?? { id: ++serial, session, project, status: 'running' }
    const attached = desktop && !task.desktop
    if (desktop) task.desktop = true
    if (kind === 'start') {
      if (task.started !== undefined) return !!attached
      task.started = started ?? now
    } else if (kind === 'request') {
      if (task.pending !== undefined || task.status === 'waiting') return false
      task.pending = now + 4000
    } else if (kind === 'stop') {
      finish(key)
      task.started ??= started
      task.finished = finished ?? now
      task.status = 'replied'
      task.pending = undefined
    } else return false
    task.updated = now
    tasks.set(key, task)
    // 优先淘汰已回复任务。断连或客户端异常退出时，tick 也会兜底释放无后续事件的任务。
    if (tasks.size > 64) {
      const old = [...tasks].find(([, item]) => item.status === 'replied')
      tasks.delete(old?.[0] ?? tasks.keys().next().value)
    }
    if (kind === 'stop')
      return {
        id: task.id,
        project: task.project,
        duration:
          task.started === undefined ? undefined : Math.max(0, task.finished - task.started),
      }
    return !row || kind === 'start'
  }
  function tick(now) {
    let changed = false
    let alert
    for (const [key, task] of tasks) {
      const ttl = task.status === 'replied' ? 30 * 60000 : 2 * 3600000
      if (now - task.updated >= ttl) {
        tasks.delete(key)
        changed = true
      } else if (task.pending !== undefined && task.pending <= now) {
        task.pending = undefined
        task.status = 'waiting'
        alert = { id: task.id, project: task.project, approval: true }
      }
    }
    return alert ?? changed
  }
  return {
    accept,
    tick,
    list,
    removeDesktop() {
      for (const [key, task] of tasks) if (task.desktop) tasks.delete(key)
    },
    clear() {
      tasks.clear()
      ended.clear()
    },
  }
}
