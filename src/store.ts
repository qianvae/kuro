/**
 * React 与业务状态的连接层。组件通过 useKuro 读快照，通过 send 提交动作。
 * 两个 Electron 窗口各有一份模块实例，各自订阅同一个主进程，窗口之间不直接共享 JavaScript 对象。
 */
import { useSyncExternalStore } from 'react'
import { initial, update, snapshot, newCue } from '../desktop/state.mjs'
import { chime } from './chime'
export type Reminder = {
  id: string
  title: string
  next: number
  minutes: number
  custom?: boolean
}
export type Task = { id: string; title: string; due: number; done: boolean; fired: boolean }
export type Page =
  'developer' | 'morning' | 'home' | 'tasks' | 'reminders' | 'mood' | 'settings' | 'inbox'
// 列表只需要摘要、条目数和投递时间。date 表示报告所属日期，at 是文件修改时间，补发时两者可能不同。
export type Letter = {
  at: number
  id: string
  date: string
  kind: 'news' | 'jobs'
  summary: string
  count: number
}
export type Report = Omit<Letter, 'count'> & {
  items: { title: string; section?: string; detail: string; url: string }[]
}
export type Action = { type: string; id?: string; value?: unknown }
export type Activity = 'idle' | 'sleep' | 'play'
export type Forecast = {
  date: string
  condition: string
  high: number
  low: number
  chance: number | null
  at: number
  stale?: boolean
}
export type GitStatus = {
  branch: string
  oid: string
  history: { oid: string; time: number; subject: string }[]
  upstream: string
  ahead: number | null
  behind: number | null
  changed: number
  conflicts: number
}
export type CodexCommand = 'install' | 'check' | 'remove' | 'test' | 'dismiss' | 'open'
export type CodexResult = 'basic' | 'ready' | 'off' | 'error' | 'repair' | 'ok'
export type CodexJob = {
  desktop?: boolean
  id: number
  project?: string
  status: 'running' | 'replied'
  started?: number
  finished?: number
}
export type State = {
  codexPrivacy?: boolean
  codexDesktop?: boolean
  codexHookStatus?: Exclude<CodexResult, 'ok'>
  codexDesktopStatus?: 'ready' | 'missing' | 'unavailable' | 'paused'
  codexJobs?: CodexJob[]
  codexWork?: 'running'
  codexTip?: { test?: boolean; duration?: number; project?: string; serial: number }
  codexReply?: number
  lastStop?: number
  developer?: boolean
  projects?: string[]
  morning?: boolean
  morningTime?: string
  morningUntil?: number
  morningRemaining?: number
  calendarCue?: number
  loginStatus?: { enabled: boolean; pending?: boolean; error?: boolean }
  mail?: Letter[]
  readMail?: string[]
  starredMail?: string[]
  activity?: { name: Activity; since: number }
  tasks: Task[]
  moods: { mood: number; at: number }[]
  alerts: {
    id: string
    title: string
    task: boolean
    calendarStart?: number
    others?: { title: string; start: number }[]
    canDelay?: boolean
  }[]
  reminders: Reminder[]
  dailyOutfit?: boolean
  weatherOutfit?: boolean
  festiveOutfit?: boolean
  birthday?: string
  calendarEnabled?: boolean
  calendarStatus?:
    'off' | 'ready' | 'denied' | 'unrequested' | 'writeOnly' | 'loading' | 'missing' | 'error'
  agenda?: { title: string; start: number; end: number; allDay: boolean }[]
  outfitForecast?: Forecast | null
  napMinutes?: number
  naturalRest?: 'drowsy' | 'sleep'
  quiet: boolean
  sound?: boolean
  volume?: number
  visible: boolean
  showInFullScreen?: boolean
  hideOnMirror?: boolean
  mirrorStatus?: 'off' | 'checking' | 'clear' | 'mirrored' | 'error'
  mirrorHidden?: boolean
  size: number
}
// 类型声明只描述 API 形状。真实实现来自 desktop/preload.cjs，普通浏览器中 window.kuro 不存在。
declare global {
  interface Window {
    kuro?: {
      codex: (op: CodexCommand) => Promise<CodexResult>
      project: (
        op: 'enable' | 'add' | 'remove' | 'inspect' | 'reveal',
        value?: string | boolean,
      ) => Promise<{ status?: GitStatus; error?: string }>
      onGitCommit: (fn: () => void) => () => void
      onProjectChanged: (fn: () => void) => () => void
      read: () => State
      action: (a: Action) => void
      subscribe: (fn: (state: State) => void) => void
      onPage: (fn: (page: Page, id?: string) => void) => void
      page: (p: Page, id?: string) => void
      report: (id: string) => Report | null
      weather: () => Promise<Forecast | null>
      forecastSource: () => void
      source: (id: string, index: number) => Promise<boolean>
      move: (action: string) => void
      menu: () => void
      hit: (on: boolean) => void
      onGaze: (fn: (x: number, y: number) => void) => () => void
      onPlay: (fn: (pose: 'hug' | 'jobs' | 'news') => void) => void
      play: () => void
    }
  }
}
export const api = window.kuro
export const floating = location.hash === '#pet'
// 桌面版优先同步读取主进程快照。网页预览在自己的 localStorage 保存数据，便于独立调试。
let state: State = api?.read() ?? JSON.parse(localStorage.getItem('kuro.v1') || 'null') ?? initial()
const listeners = new Set<() => void>()
// 先用旧快照判断提示音，再替换引用并通知组件。如果先覆盖 state，就失去了判断哪些消息刚到达的依据。
function receive(s: State) {
  if (state === s) return
  const cue = !floating && newCue(state, s)
  state = s
  if (!api) localStorage.setItem('kuro.v1', JSON.stringify(snapshot(s)))
  listeners.forEach((fn) => fn())
  if (cue) void chime(cue, s.volume)
}
api?.subscribe(receive)
// 桌面版等待广播再刷新 UI，让主进程统一决定动作是否生效。网页预览直接运行同一个 update。
export function send(type: string, id?: string, value?: unknown) {
  const a = { type, id, value }
  if (api) api.action(a)
  else receive(update(state, a))
}
if (!api) setInterval(() => send('tick'), 1000)
// useSyncExternalStore 需要订阅函数和快照读取函数。两次更新之间返回同一个引用，React 才能判定状态稳定。
export function useKuro() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    () => state,
  )
}
