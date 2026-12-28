// 一个轮次对应一个任务。窗口只拿本次启动的编号，不拿会话摘要。时间统一用毫秒。
export function codexTasks() {
  const tasks = new Map()
  const ended = new Set()
  let serial = 0
  const priority = { running: 0, replied: 1 }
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
    // PermissionRequest 只表示有操作请求权限。自动审批、工具运行或继续思考都可能长时间没有
    // PostToolUse。两类事件只刷新已知轮次的活跃时间，既不创建任务，也不推断需要用户确认。
    if (kind === 'request' || kind === 'progress') {
      if (row) row.updated = now
      return false
    }
    const task = row ?? { id: ++serial, session, project, status: 'running' }
    const attached = desktop && !task.desktop
    if (desktop) task.desktop = true
    if (kind === 'start') {
      if (task.started !== undefined) return !!attached
      task.started = started ?? now
    } else if (kind === 'stop') {
      finish(key)
      task.started ??= started
      task.finished = finished ?? now
      task.status = 'replied'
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
    for (const [key, task] of tasks) {
      const ttl = task.status === 'replied' ? 30 * 60000 : 2 * 3600000
      if (now - task.updated >= ttl) {
        tasks.delete(key)
        changed = true
      }
    }
    return changed
  }
  return {
    accept,
    tick,
    list,
    // 手动关闭桌面同步只移除桌面任务。Hook 残缺时，其他运行中的任务也可能收不到结束事件。
    // 仅移出工作列表，不写入 ended，迟到的有效 Stop 仍能提醒一次。
    removeUntracked(hooksIncomplete = false) {
      for (const [key, task] of tasks)
        if (task.desktop || (hooksIncomplete && task.status === 'running')) tasks.delete(key)
    },
    clear() {
      tasks.clear()
      ended.clear()
    },
  }
}
