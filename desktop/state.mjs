/**
 * 桌面版和网页预览共用的业务规则。可以把 update 当作一个 reducer，输入旧状态、动作和当前时间，返回下一份状态。
 * 这里不调用 Electron、React 或文件系统。测试可以直接传入某个时刻，验证一小时后的行为。
 */
import { validBirthday } from './life.mjs'
import { dayKey, inMorningWindow, morningAction, validMorning } from './briefing.mjs'

export const petName = '大壮'
export const playDuration = 18000
export const defaultVolume = 75
export const napChoices = [0, 5, 10, 15, 30]
export const defaultNap = 5

// Mac 返回距上次键鼠操作的秒数。只保存分钟偏好，当前困意由主进程临时计算，重启不续播。
export function napPhase(seconds, minutes = defaultNap) {
  if (!napChoices.includes(minutes) || !minutes || !Number.isFinite(seconds)) return
  const left = minutes * 60 - seconds
  if (left <= 0) return 'sleep'
  if (left <= 8) return 'drowsy'
}

// 按时效排列展示队列。日历提醒会在开会时过期，排在最前；任务和生活提醒各自保持入队顺序。
// 始终返回新数组，避免改动存档中的队列，或把系统日历信息带进存档。
export function orderedAlerts(alerts, meeting) {
  const ordered = [...alerts.filter((a) => a.task), ...alerts.filter((a) => !a.task)]
  if (meeting) ordered.unshift(meeting)
  return ordered
}

// 比较前后两份状态，只有刚出现的任务提醒、Codex 回复、简报和新信件才触发声音。两个窗口收到同一次广播，
// 由 store.ts 只在小窝窗口调用本函数，避免两个音源叠加。
export function newCue(previous, next) {
  if (next.mirrorHidden || next.quiet || next.sound === false) return
  if (next.alerts.some((a) => a.task && !previous.alerts.some((old) => old.id === a.id)))
    return 'task'
  // 序号由主进程按日程实例递增。列表重排、退出安静模式或结束镜像不会让同一场会议再响。
  if (next.calendarCue && next.calendarCue !== previous.calendarCue) return 'task'
  if (next.codexTip && next.codexTip.serial !== previous.codexTip?.serial) return 'mail'
  if (next.morningUntil && !previous.morningUntil && !previous.morningRemaining) return 'mail'
  if (next.mail?.length) {
    const known = new Set(previous.mail?.map((m) => m.id))
    if (next.mail.some((m) => !known.has(m.id) && !next.readMail?.includes(m.id))) return 'mail'
  }
}

// 快照只保留下次启动仍有意义的数据。比如保留晨报已投递的日期，丢弃气泡倒计时和本次睡觉、玩球动作。
export function snapshot(state) {
  const { activity, morningUntil, morningRemaining, ...saved } = state
  return saved
}

// 新用户默认值。旧用户从磁盘直接恢复，新增可选字段时，读取处也要给缺失字段提供兼容的默认行为。
export function initial() {
  return {
    tasks: [],
    moods: [],
    alerts: [],
    developer: false,
    projects: [],
    dailyOutfit: true,
    weatherOutfit: true,
    calendarEnabled: false,
    festiveOutfit: true,
    napMinutes: defaultNap,
    quiet: false,
    sound: true,
    volume: defaultVolume,
    visible: true,
    showInFullScreen: true,
    hideOnMirror: false,
    size: 184,
    reminders: [
      { id: 'water', title: '喝点水吧', minutes: 60, next: 0 },
      { id: 'stretch', title: '起来走走', minutes: 90, next: 0 },
      { id: 'eyes', title: '让眼睛休息一下', minutes: 30, next: 0 },
    ],
  }
}
// 每条生活提醒用同一份规则校验。表单负责即时反馈，主进程仍要独立校验来自窗口的动作。
export const reminderTitleLimit = 30
export const reminderMaxMinutes = 1440
export function validInterval(minutes) {
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= reminderMaxMinutes
}
const minute = 60000
export function update(state, action, now = Date.now()) {
  // 在副本上修改嵌套数组，保留旧值给提示音和动画做前后比较。无效动作直接返回原引用。
  const s = structuredClone(state)
  const { type, id, value } = action
  const task = s.tasks.find((t) => t.id === id)
  const reminder = s.reminders.find((r) => r.id === id)
  function clearMorning() {
    delete s.morningUntil
    delete s.morningRemaining
  }
  function clearAlert() {
    s.alerts = s.alerts.filter((a) => a.id !== id)
  }
  switch (type) {
    case 'morning':
      s.morning = !!value
      if (!s.morning) clearMorning()
      break
    case 'morningTime':
      if (!validMorning(value)) return state
      s.morningTime = value
      break
    // morningDay 管当天去重，morningUntil 管 90 秒的显示期限。收起气泡无需清除去重记录。
    case 'showMorning':
      if (morningAction(state, now) !== type) return state
      s.morningDay = dayKey(new Date(now))
      s.morningUntil = now + 90000
      break
    // 晨报已经显示后遇到更紧急的提醒，只保留剩余毫秒数，恢复时也不重复响铃。
    case 'pauseMorning':
      if (!s.morningUntil || s.morningUntil <= now) return state
      s.morningRemaining = s.morningUntil - now
      delete s.morningUntil
      break
    case 'resumeMorning':
      if (morningAction(state, now) !== type) return state
      s.morningUntil = now + s.morningRemaining
      delete s.morningRemaining
      break
    // 主动打开时可能正被会议挡住，尚未创建气泡。只有实际打开才记已读，定时关闭不记。
    case 'readMorning': {
      const date = new Date(now)
      if (inMorningWindow(state, date)) s.morningDay = dayKey(date)
      if (s.morningDay === state.morningDay && !s.morningUntil && !s.morningRemaining) return state
      clearMorning()
      break
    }
    case 'closeMorning':
      if (!s.morningUntil && !s.morningRemaining) return state
      clearMorning()
      break
    case 'volume':
      if (!Number.isFinite(value)) return state
      s.volume = Math.max(5, Math.min(100, Math.round(value)))
      break
    // 这些动作只能由主进程的项目入口生成。只保存开关与目录，Git 快照在每次打开时重新读取。
    case 'codexPrivacy':
    case 'codexDesktop':
      if (!state.developer || typeof value !== 'boolean') return state
      s[type] = value
      break
    case 'developer':
      if (typeof value !== 'boolean' || value === state.developer) return state
      s.developer = value
      break
    case 'addProject':
      if (!s.developer || typeof value !== 'string' || !value || s.projects?.includes(value))
        return state
      s.projects = [...(s.projects ?? []), value]
      break
    case 'removeProject':
      if (!s.projects?.includes(value)) return state
      s.projects = s.projects.filter((folder) => folder !== value)
      break
    case 'birthday':
      if (!validBirthday(value)) return state
      s.birthday = value
      break
    case 'calendarEnabled':
    case 'weatherOutfit':
    case 'festiveOutfit':
      if (typeof value !== 'boolean') return state
      s[type] = value
      break
    case 'dailyOutfit':
      if (typeof value !== 'boolean') return state
      s.dailyOutfit = value
      break
    case 'sound':
      s.sound = !!value
      break
    // 收藏和已读分别保存报告 ID，正文仍在独立文件中。Set 用来去重，写回数组便于 JSON 序列化。
    case 'starMail': {
      if (!id || !/^(jobs|news)-\d{4}-\d{2}-\d{2}$/.test(id)) return state
      const starred = new Set(s.starredMail)
      if (starred.has(id)) starred.delete(id)
      else starred.add(id)
      s.starredMail = [...starred]
      break
    }
    case 'readBatch': {
      if (!Array.isArray(value)) return state
      const ids = value.filter(
        (id) => typeof id === 'string' && /^(jobs|news)-\d{4}-\d{2}-\d{2}$/.test(id),
      )
      s.readMail = [...new Set([...(s.readMail ?? []), ...ids])]
      if (s.readMail.length === (state.readMail?.length ?? 0)) return state
      break
    }
    case 'readMail':
      if (!id || s.readMail?.includes(id)) return state
      s.readMail = [...(s.readMail ?? []), id]
      break
    // due 是毫秒时间戳，0 表示不定时。done 表示用户是否完成，fired 为真时跳过本次到期检查，避免重复提醒。
    case 'add': {
      const title = String(value.title).trim().slice(0, 80)
      if (!title || task || reminder) return state
      s.tasks.push({ id, title, due: value.due || 0, done: false, fired: false })
      break
    }
    case 'editTask': {
      const title = typeof value?.title === 'string' ? value.title.trim() : ''
      if (!task || !title || title.length > 80) return state
      // 省略 due 表示只改标题。用户编辑期间可能在桌宠气泡点过推迟，必须以主进程的最新时间为准。
      const due = value.due === undefined ? task.due : value.due
      if (due !== task.due) {
        if (
          due !== 0 &&
          (!Number.isInteger(due) || due <= now || !Number.isFinite(new Date(due).getTime()))
        )
          return state
        task.due = due
        task.fired = task.done
        clearAlert()
      } else {
        if (title === task.title) return state
        // 保留队列位置和 fired，已弹出的任务只更新文字，避免重新响铃。
        const alert = s.alerts.find((a) => a.id === id && a.task)
        if (alert) alert.title = title
      }
      task.title = title
      break
    }
    case 'done':
      if (!task) return state
      task.done = !task.done
      // 撤销完成时，未来的任务还能再次提醒，已经过期的任务则避免立刻再弹一次。
      task.fired = task.done || task.due <= now
      clearAlert()
      break
    case 'delete':
      s.tasks = s.tasks.filter((t) => t.id !== id)
      clearAlert()
      break
    // 新增后立即开始计时。任务和生活提醒共用气泡队列，ID 不能冲突。
    // 只有新建项带 custom 标记，旧版存档中的三项默认提醒无需迁移。
    case 'addReminder':
    case 'editReminder': {
      const title = typeof value?.title === 'string' ? value.title.trim() : ''
      if (!title || title.length > reminderTitleLimit || !validInterval(value.minutes)) return state
      const minutes = value.minutes
      if (type === 'addReminder') {
        if (typeof id !== 'string' || !id.trim() || task || reminder) return state
        s.reminders.unshift({ id, title, minutes, next: now + minutes * minute, custom: true })
      } else {
        if (!reminder?.custom) return state
        reminder.title = title
        if (minutes !== reminder.minutes) {
          // 修改间隔时重新计时，已关闭的提醒仍保持关闭。
          reminder.minutes = minutes
          if (reminder.next) reminder.next = now + minutes * minute
          clearAlert()
        } else {
          // 只改名要保留倒计时和“10 分钟后”的选择，并更新已经弹出的气泡。
          const alert = s.alerts.find((a) => a.id === id)
          if (alert) alert.title = title
        }
      }
      break
    }
    case 'deleteReminder':
      if (!reminder?.custom) return state
      s.reminders = s.reminders.filter((r) => r.id !== id)
      clearAlert()
      break
    case 'reminder':
      if (!reminder || !validInterval(value?.minutes) || typeof value.enabled !== 'boolean')
        return state
      reminder.minutes = value.minutes
      reminder.next = value.enabled ? now + reminder.minutes * minute : 0
      clearAlert()
      break
    case 'mood':
      s.moods.unshift({ at: now, mood: value })
      break
    case 'napMinutes':
      if (!napChoices.includes(value) || s.napMinutes === value) return state
      s.napMinutes = value
      break
    case 'activity':
      if (!['idle', 'sleep', 'play'].includes(value)) return state
      s.activity = { name: value, since: now }
      break
    // 安静陪伴会移除生活提醒气泡，保留任务提醒。单独选择睡觉只更新 activity，不会改变这个开关。
    case 'quiet':
      s.quiet = !!value
      if (s.quiet) clearMorning()
      delete s.activity
      if (s.quiet) s.alerts = s.alerts.filter((a) => a.task)
      break
    case 'position':
      s.position = value
      break
    case 'showInFullScreen':
    case 'hideOnMirror':
      if (typeof value !== 'boolean' || state[type] === value) return state
      s[type] = value
      break
    case 'visible':
      s.visible = !!value
      if (!s.visible) clearMorning()
      break
    case 'size':
      s.size = Math.max(124, Math.min(300, value))
      break
    case 'dismiss':
      clearAlert()
      break
    // 推迟要同时处理旧气泡和下次到期时间。一次性任务还需要重新允许触发，否则下一轮 tick 会跳过它。
    case 'snooze':
      if (task && !task.done) {
        task.due = now + 10 * minute
        task.fired = false
      }
      if (reminder && reminder.next) reminder.next = now + 10 * minute
      clearAlert()
      break
    // 每次只处理已到期且尚未投递的任务。先更新 fired 再入队，下一次检查即使气泡还在也不会重复添加。
    case 'tick': {
      let changed = false
      if (s.activity?.name === 'play' && now - s.activity.since >= playDuration) {
        delete s.activity
        changed = true
      }
      for (const t of s.tasks) {
        if (!t.done && !t.fired && t.due && t.due <= now) {
          t.fired = true
          s.alerts.push({ id: t.id, title: t.title, task: true })
          changed = true
        }
      }
      for (const r of s.reminders) {
        if (r.next && r.next <= now) {
          // 周期提醒从本次检查时间重新计时。长时间休眠后只补一次，安静期间仍推进时钟，避免退出安静模式后集中弹出。
          r.next = now + r.minutes * minute
          if (!s.quiet && !s.alerts.some((a) => a.id === r.id))
            s.alerts.push({ id: r.id, title: r.title, task: false })
          changed = true
        }
      }
      if (!changed) return state
      break
    }
    default:
      return state
  }
  return s
}
