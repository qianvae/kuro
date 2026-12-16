import { useSyncExternalStore } from 'react'
import { initial, update, snapshot, newCue } from '../desktop/state.mjs'
import { chime } from './chime'
export type Task = { id: string; title: string; due: number; done: boolean; fired: boolean }
export type Page = 'morning' | 'home' | 'tasks' | 'reminders' | 'mood' | 'settings' | 'inbox'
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
export type State = {
  morning?: boolean
  morningTime?: string
  morningUntil?: number
  loginStatus?: { enabled: boolean; pending?: boolean; error?: boolean }
  mail?: Letter[]
  readMail?: string[]
  starredMail?: string[]
  activity?: { name: Activity; since: number }
  tasks: Task[]
  moods: { mood: number; at: number }[]
  alerts: { id: string; title: string; task: boolean }[]
  reminders: { id: string; title: string; next: number; minutes: number }[]
  quiet: boolean
  sound?: boolean
  volume?: number
  visible: boolean
  size: number
}
declare global {
  interface Window {
    kuro?: {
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
let state: State = api?.read() ?? JSON.parse(localStorage.getItem('kuro.v1') || 'null') ?? initial()
const listeners = new Set<() => void>()
function receive(s: State) {
  if (state === s) return
  const cue = !floating && newCue(state, s)
  state = s
  if (!api) localStorage.setItem('kuro.v1', JSON.stringify(snapshot(s)))
  listeners.forEach((fn) => fn())
  if (cue) void chime(cue, s.volume)
}
api?.subscribe(receive)
export function send(type: string, id?: string, value?: unknown) {
  const a = { type, id, value }
  if (api) api.action(a)
  else receive(update(state, a))
}
if (!api) setInterval(() => send('tick'), 1000)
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
