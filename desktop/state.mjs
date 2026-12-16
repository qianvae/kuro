import { dayKey, morningAction, validMorning } from './briefing.mjs'

export const petName = '大壮'
export const playDuration = 18000
export const defaultVolume = 75

// Both windows receive the same state. Only the main panel plays the cue.
export function newCue(previous, next) {
  if (next.quiet || next.sound === false) return
  if (next.alerts.some((a) => a.task && !previous.alerts.some((old) => old.id === a.id)))
    return 'task'
  if (next.morningUntil && !previous.morningUntil) return 'mail'
  if (next.mail?.length) {
    const known = new Set(previous.mail?.map((m) => m.id))
    if (next.mail.some((m) => !known.has(m.id) && !next.readMail?.includes(m.id))) return 'mail'
  }
}

// The pose is shared between windows but never stored as a user preference.
export function snapshot(state) {
  const { activity, morningUntil, ...saved } = state
  return saved
}

export function initial() {
  return {
    tasks: [],
    moods: [],
    alerts: [],
    quiet: false,
    sound: true,
    volume: defaultVolume,
    visible: true,
    size: 184,
    reminders: [
      { id: 'water', title: '喝点水吧', minutes: 60, next: 0 },
      { id: 'stretch', title: '起来走走', minutes: 90, next: 0 },
      { id: 'eyes', title: '让眼睛休息一下', minutes: 30, next: 0 },
    ],
  }
}
const minute = 60000
export function update(state, action, now = Date.now()) {
  const s = structuredClone(state)
  const { type, id, value } = action
  const task = s.tasks.find((t) => t.id === id)
  const reminder = s.reminders.find((r) => r.id === id)
  function clearAlert() {
    s.alerts = s.alerts.filter((a) => a.id !== id)
  }
  switch (type) {
    case 'morning':
      s.morning = !!value
      if (!s.morning) delete s.morningUntil
      break
    case 'morningTime':
      if (!validMorning(value)) return state
      s.morningTime = value
      break
    case 'showMorning':
      if (morningAction(state, now) !== type) return state
      s.morningDay = dayKey(new Date(now))
      s.morningUntil = now + 90000
      break
    case 'closeMorning':
      if (!s.morningUntil) return state
      delete s.morningUntil
      break
    case 'volume':
      if (!Number.isFinite(value)) return state
      s.volume = Math.max(5, Math.min(100, Math.round(value)))
      break
    case 'sound':
      s.sound = !!value
      break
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
    case 'add': {
      const title = String(value.title).trim().slice(0, 80)
      if (!title || task || reminder) return state
      s.tasks.push({ id, title, due: value.due || 0, done: false, fired: false })
      break
    }
    case 'done':
      if (!task) return state
      task.done = !task.done
      task.fired = task.done || task.due <= now
      clearAlert()
      break
    case 'delete':
      s.tasks = s.tasks.filter((t) => t.id !== id)
      clearAlert()
      break
    case 'reminder':
      if (!reminder) return state
      reminder.minutes = Math.min(1440, Math.max(1, Math.round(Number(value.minutes) || 1)))
      reminder.next = value.enabled ? now + reminder.minutes * minute : 0
      clearAlert()
      break
    case 'mood':
      s.moods.unshift({ at: now, mood: value })
      break
    case 'activity':
      if (!['idle', 'sleep', 'play'].includes(value)) return state
      s.activity = { name: value, since: now }
      break
    case 'quiet':
      s.quiet = !!value
      if (s.quiet) delete s.morningUntil
      delete s.activity
      if (s.quiet) s.alerts = s.alerts.filter((a) => a.task)
      break
    case 'position':
      s.position = value
      break
    case 'visible':
      s.visible = !!value
      if (!s.visible) delete s.morningUntil
      break
    case 'size':
      s.size = Math.max(124, Math.min(300, value))
      break
    case 'dismiss':
      clearAlert()
      break
    case 'snooze':
      if (task && !task.done) {
        task.due = now + 10 * minute
        task.fired = false
      }
      if (reminder && reminder.next) reminder.next = now + 10 * minute
      clearAlert()
      break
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
