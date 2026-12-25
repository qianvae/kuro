/**
 * 小窝和桌宠共用的 React 入口。建议先看文件末尾的 createRoot，按地址里的 #pet 选择 Floating 或 Panel。
 * 读任务功能时先找 TaskEditor.submit，再跟到 store.ts 的 send。读交互动作时先看 usePose，再看 Puppy.tsx。
 */
import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  Bell,
  Cast,
  Cake,
  CloudSun,
  Fullscreen,
  BookHeart,
  CalendarDays,
  Check,
  CodeXml,
  ChevronRight,
  Coffee,
  Droplets,
  Eye,
  Heart,
  Home,
  ListChecks,
  Mail,
  Moon,
  MoonStar,
  Sun,
  Sunrise,
  Volleyball,
  Volume2,
  PawPrint,
  Pencil,
  Power,
  Plus,
  Settings2,
  Shirt,
  Smile,
  Sparkles,
  Trash2,
  Wind,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  api,
  floating,
  send,
  useKuro,
  type Page,
  type Activity,
  type Report,
  type Reminder,
  type Task,
} from './store'
import { CodexTip } from './Codex'
import { Developer } from './Developer'
import { ReminderEditor } from './ReminderEditor'
import { Briefing, MorningTip } from './Briefing'
import {
  dayKey as localDay,
  defaultMorning,
  validMorning,
  weatherCity,
} from '../desktop/briefing.mjs'
import { Inbox, MailTip, useDelivery, useUnread } from './Inbox'
import { chime } from './chime'
import { defaultNap, napChoices, defaultVolume, petName } from '../desktop/state.mjs'
import { parseTask } from './taskText.mjs'
import { outfitFor } from './wardrobe'
import { Puppy, pickPart } from './Puppy'
import { movedBeyondTap, reactions, type Reaction } from './touch'
import { type Pose } from './shiba'
import portrait from '../art/kuro.png'
import './style.css'

document.title = floating ? '小黑柴' + petName : petName + '的小窝'

const nav: [Page, string, LucideIcon][] = [
  ['home', '小窝', Home],
  ['tasks', '任务', ListChecks],
  ['reminders', '提醒', Bell],
  ['mood', '心情', BookHeart],
  ['inbox', '收件箱', Mail],
]
if (api) nav.push(['developer', '开发', CodeXml])
const moods = ['开心', '不错', '平静', '疲惫', '难过']
const words = [
  '今天的快乐，我也分到一半啦！',
  '那就一起摇摇尾巴吧。',
  '这样安安静静的，也很好。',
  '辛苦啦，靠着我休息一会儿吧。',
  '想哭也没关系，我在这里陪你。',
]
const pad = (n: number) => String(n).padStart(2, '0')
function when(n: number, full = false) {
  const d = new Date(n)
  return (
    (full || localDay(d) !== localDay(new Date())
      ? d.getMonth() + 1 + ' 月 ' + d.getDate() + ' 日  '
      : '') +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes())
  )
}
// mode 来自两个窗口共享的活动，action 是当前窗口的短暂动作。例如摸头暂时覆盖闲置，计时结束后回到最新的 mode。
// Floating 在拖动时优先显示抓起动作，自动送信则要等大壮空闲。最终姿势由 Puppy 接收。
function usePose() {
  const { quiet, activity, tasks, alerts, naturalRest } = useKuro()
  const lastTasks = useRef(tasks)
  const alertId = alerts[0]?.task || alerts[0]?.calendarStart ? alerts[0].id : undefined
  const lastAlert = useRef(alertId)
  const mode = activity?.name ?? (quiet ? 'sleep' : 'idle')
  const [action, act] = useState<Pose | null>(null)
  const timer = useRef(0)
  function play(p: Pose | null, ms = 2300) {
    clearTimeout(timer.current)
    act(p)
    if (p) timer.current = window.setTimeout(() => act(null), ms)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    play(null)
  }, [quiet])
  // 显式切换活动时清掉短动作。玩球自然结束会删除 activity，此时保留正在执行的呼吸练习等动作。
  useEffect(() => {
    if (activity?.since !== undefined) play(null)
  }, [activity?.since])
  // 比较前后状态来触发抬爪或庆祝。从任务页、气泡或简报完成任务都能复用这里，首次加载旧记录时也不会误触发。
  useEffect(() => {
    const due = alertId && lastAlert.current !== alertId
    const before = lastTasks.current
    lastTasks.current = tasks
    lastAlert.current = alertId
    if (quiet || mode !== 'idle' || (action && action !== 'notice' && action !== 'commit')) return
    if (due) play('notice', 2200)
    else {
      const pending = new Set(before.filter((t) => !t.done).map((t) => t.id))
      if (tasks.some((t) => t.done && pending.has(t.id))) play('cheer', 1950)
    }
  }, [tasks, alertId, quiet, mode])
  function choose(name: Activity) {
    send('activity', undefined, name)
  }
  const [replay, restart] = useState(0)
  function touch(part: Reaction) {
    if (mode === 'sleep' || naturalRest) choose('idle')
    else if (mode === 'play') choose('play')
    else {
      // 翻身时再点一下就摸摸它，避免连续翻身。单击动作属于当前窗口，无需写盘或广播。
      const reaction = action === 'belly' ? 'pat' : part
      restart((n) => n + 1)
      play(reaction, reactions[reaction][0])
    }
  }
  function stroke(reaction: 'pat' | 'belly') {
    play(reaction, reaction === 'belly' ? 3600 : 1800)
  }
  return { pose: action ?? mode, mode, replay, play, touch, stroke, choose, since: activity?.since }
}
// 两个窗口都展示队首提醒。点击时发送相同的 ID，主进程更新队列后，两边再一起显示下一条。
function Alert() {
  const { alerts, volume } = useKuro()
  if (!alerts.length) return null
  const { id, title, task, calendarStart, others } = alerts[0]
  if (calendarStart)
    return (
      <aside className="alert">
        <strong>
          <CalendarDays size={15} />
          <span>
            {when(calendarStart)} · {title}
          </span>
        </strong>
        {!!others?.length && (
          <ul className="other-meetings" aria-label="同时段的其他日程">
            {others.map((item, index) => (
              <li key={index} title={item.title}>
                {when(item.start)} · {item.title}
              </li>
            ))}
          </ul>
        )}
        <div>
          <button onClick={() => send('calendarDismiss', id)}>
            {others?.length ? '确认首条' : '知道了'}
          </button>
          {alerts[0].canDelay && (
            <button onClick={() => send('calendarLater', id)}>5 分钟后</button>
          )}
          <button
            onClick={() => {
              send('calendarDismiss', id)
              api?.page('morning')
            }}
          >
            看日程
          </button>
        </div>
      </aside>
    )
  return (
    <aside className="alert">
      <strong>
        <Bell size={15} />
        <span>{title}</span>
      </strong>
      <div>
        <button onClick={() => send(task ? 'done' : 'dismiss', id)}>
          {task ? '已完成' : '知道啦'}
        </button>
        <button onClick={() => send('snooze', id)}>10 分钟后</button>
        {task && (
          <button
            aria-label="重播任务提示音"
            title="重播任务提示音"
            onClick={() => void chime('task', volume)}
          >
            <Volume2 size={14} />
          </button>
        )}
        <button aria-label="关闭提醒" onClick={() => send('dismiss', id)}>
          <X size={14} />
        </button>
      </div>
    </aside>
  )
}
// 桌宠窗口把三件事放在一起协调，分别是气泡优先级、点击穿透和拖拽手势。3D 绘制交给 Puppy。
function Floating() {
  const { size, alerts, quiet, morningUntil, visible, codexTip, codexWork } = useKuro()
  const unread = useUnread()
  const { pose, replay, play, touch, stroke, since } = usePose()
  const [tip, showTip] = useState(true)
  const [carrying, carry] = useState(false)
  const preview = pose === 'news' || pose === 'jobs'
  // 任务和生活提醒优先，接着是晨报、Codex 回复和来信。气泡可以先展示，叼信动作还要等狗空闲。
  const canNotify = visible && !preview && !quiet && !alerts.length && !morningUntil
  const canDeliver = canNotify && !codexTip
  const { next, active, later } = useDelivery(canDeliver && pose === 'idle' && !carrying)
  // 按下和抬起必须指向同一封信。期间若有新报告、提醒或试送切换，取消点击，避免误读。
  const delivery = preview ? pose : active?.id
  const drag = useRef<{
    screenX: number
    screenY: number
    moved: boolean
    part: Reaction
    delivery?: string
  } | null>(null)
  useEffect(() => {
    api?.onPlay((kind) => play(kind, kind === 'hug' ? 2300 : 6500))
    const timer = setTimeout(() => showTip(false), 7500)
    return () => clearTimeout(timer)
  }, [])
  // 只在新事件到达时抬爪。后续让出提醒位置或结束拖动时不重播。
  useEffect(() => {
    if (codexTip && canNotify && !carrying && pose === 'idle')
      play(codexTip.test ? 'notice' : 'reply', 2200)
  }, [codexTip?.serial])
  // Git 只在空闲时庆祝，不打断叼信、拖动或用户操作。订阅随可用状态更新，忙时不积压动画。
  const canCelebrate = canDeliver && !active && pose === 'idle' && !carrying
  useEffect(() => {
    if (!canCelebrate) return
    return api?.onGitCommit(() => play('commit', 1950))
  }, [canCelebrate])
  // 鼠标释放、取消和丢失捕获都可能到这里。先清除拖动记录，重复到达的结束事件就不会再触发一次点击。
  function end(release?: { screenX: number; screenY: number }) {
    if (!drag.current) return
    const press = drag.current
    drag.current = null
    api?.move('end')
    carry(false)
    if (release && !press.moved && !movedBeyondTap(press, release) && press.delivery === delivery) {
      if (preview) play(null)
      else if (active) api?.page('inbox', active.id)
      else touch(press.part)
    }
  }
  return (
    <div
      className="floating"
      onContextMenu={(e) => {
        e.preventDefault()
        api?.menu()
      }}
    >
      <Alert />
      {!alerts.length && !quiet && morningUntil && <MorningTip />}
      {canNotify && codexTip && <CodexTip key={codexTip.serial} tip={codexTip} />}
      {canDeliver && next && <MailTip next={next} later={later} count={unread.length} />}
      {preview && !alerts.length && !morningUntil && (
        <small>试送{pose === 'jobs' ? '信封' : '报纸'} · 点我收起</small>
      )}
      {!preview &&
        !alerts.length &&
        !morningUntil &&
        !unread.length &&
        !codexTip &&
        !codexWork &&
        tip &&
        pose !== 'commit' && (
          <small>
            {pose === 'idle' && !quiet
              ? '点点耳朵、鼻尖或爪子 · 双击打开小窝'
              : '双击打开小窝 · 右键看菜单'}
          </small>
        )}
      <div
        style={{ width: size, height: size }}
        onDoubleClick={(e) => {
          if (pickPart(e.currentTarget.querySelector('.puppy')!, e).part) api?.page('home')
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return
          // 按下时记住碰到的部位，松手后确认没有拖动才播放，避免狗在两次事件之间转头造成误判。
          const { part } = pickPart(e.currentTarget.querySelector('.puppy')!, e)
          if (!part) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { screenX: e.screenX, screenY: e.screenY, moved: false, part, delivery }
          api?.move('start')
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !e.isPrimary) return
          if (!d.moved && movedBeyondTap(d, e)) {
            d.moved = true
            play(null)
            carry(true)
          }
          if (d.moved) api?.move('drag')
        }}
        onPointerUp={(e) => e.isPrimary && end(e)}
        onPointerCancel={(e) => e.isPrimary && end()}
        onLostPointerCapture={(e) => e.isPrimary && end()}
      >
        <Puppy
          floating
          pose={carrying ? 'drag' : (active?.kind ?? pose)}
          since={since}
          replay={replay}
          onTouch={touch}
          onStroke={stroke}
        />
      </div>
    </div>
  )
}
function Face({ i }: { i: number }) {
  const colors = ['#ffcb4d', '#ffa889', '#a9d5a0', '#b5b5e6', '#9dc9ec']
  return (
    <svg viewBox="0 0 48 48" width="46" height="46" aria-hidden>
      <circle cx="24" cy="24" r="22" fill={colors[i]} />
      <g fill="#ff7a67" opacity=".46">
        <ellipse cx="11.9" cy="28" rx="4" ry="2.3" />
        <ellipse cx="36.1" cy="28" rx="4" ry="2.3" />
      </g>
      <g stroke="#493c37" strokeWidth="2.35" strokeLinecap="round" fill="none">
        {i === 0 ? (
          <path d="M12 22q3-7 7 0m10 0q3-7 7 0" />
        ) : i === 3 ? (
          <path d="M12 22q3 4 7 0m10 0q3 4 7 0" />
        ) : (
          <path d="M16 20v3m16-3v3" />
        )}
        {i === 0 ? (
          <path fill="#533429" d="M18 27Q24 30 30 27Q24 40 18 27Z" />
        ) : (
          <path d={['', 'M19 28q5 6 10 0', 'M20 28q4 2 8 0', 'M21 30h6', 'M20 31q4-5 8 0'][i]} />
        )}
        {i === 4 && <path d="M12 16l5-2m14 0l5 2" />}
      </g>
      {i === 4 && <path d="M34 24Q28 33 34 33Q40 33 34 24" fill="#effaff" />}
    </svg>
  )
}
// 小窝只展示到今天为止的任务和未定时待办，任务页展示全部。filter 产生新数组，后面的 sort 不会打乱共享快照。
function TaskList({ home, open }: { home: boolean; open: (id?: string) => void }) {
  const add = () => open()
  const { tasks } = useKuro()
  const filtered = tasks.filter(
    (t) => !home || !t.due || localDay(new Date(t.due)) <= localDay(new Date()),
  )
  const sorted = [...filtered].sort(
    (a, b) => Number(a.done) - Number(b.done) || (a.due || Infinity) - (b.due || Infinity),
  )
  return (
    <section className="card tasks">
      <div className="row">
        <h2>
          <ListChecks />
          {home ? '今日任务' : '我的任务'}
          <span className="count">
            {filtered.filter((t) => t.done).length} / {sorted.length}
          </span>
        </h2>
        <button className="add" onClick={add} aria-label="添加任务">
          <Plus size={19} />
          {!home && '添加任务'}
        </button>
      </div>
      {!sorted.length ? (
        <div className="empty">
          <div className="doodle">
            <ListChecks strokeWidth={1.6} size={32} />
            <PawPrint size={24} fill="#eab263" />
          </div>
          <span>{home ? '今天还没有任务' : '任务清单还是空的'}</span>
          <button onClick={add}>
            <Plus size={15} /> 添加任务
          </button>
        </div>
      ) : (
        <div className="task-list">
          {sorted.map((t) => (
            <div className={'item ' + (t.done ? 'completed' : '')} key={t.id}>
              <button
                role="checkbox"
                aria-checked={t.done}
                aria-label={t.title}
                onClick={() => send('done', t.id)}
                className="check"
              >
                {t.done && <Check size={15} />}
              </button>
              <button
                className="edit-task"
                aria-label={'编辑' + t.title}
                title="编辑任务"
                onClick={() => open(t.id)}
              >
                <span>{t.title}</span>
                {!!t.due && (
                  <time className={!t.done && t.due < Date.now() ? 'over' : ''}>{when(t.due)}</time>
                )}
                <Pencil size={15} />
              </button>
              <button
                className="delete"
                onClick={() => send('delete', t.id)}
                aria-label={'删除' + t.title}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
// 表单把原文、识别结果和手动调整分开存，切换“用原文”时仍能恢复识别结果。仅提交时才把任务写入共享状态。
function TaskEditor({
  task,
  close,
  saved,
}: {
  task?: Task
  close: () => void
  saved: (title: string, due: number) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    // 原生模态框将键盘焦点留在表单里，避免按 Tab 时误操作背后的完成和删除按钮。
    const el = dialog.current!
    el.showModal()
    el.querySelector('input')?.focus()
    return () => el.close()
  }, [])
  const [input, setInput] = useState(task?.title ?? '')
  const [parsed, setParsed] = useState(() => parseTask(input))
  // 编辑默认保留原文。「周五例会」这样的旧标题，只有用户主动选择识别时间才会被拆开。
  const [literal, setLiteral] = useState(!!task)
  // undefined 跟随原任务或识别结果，空字符串明确清空，其余是手选的本地时间。
  const [manual, setManual] = useState<string>()
  const [error, showError] = useState(false)
  const title = literal ? input.trim() : parsed.title
  const auto = !literal && !!parsed.due
  const original = task?.due ?? 0
  const suggestedTime = auto ? parsed.due : original
  const suggested = new Date(suggestedTime)
  const due =
    manual ??
    (suggestedTime
      ? localDay(suggested) + 'T' + pad(suggested.getHours()) + ':' + pad(suggested.getMinutes())
      : '')
  const issue = !literal && manual === undefined && parsed.issue
  const relative = auto && manual === undefined && !!parsed.delay
  const timestamp = manual !== undefined ? (manual ? new Date(manual).getTime() : 0) : suggestedTime
  // 日期控件只显示到分钟，未改期时保留原始毫秒值，过期任务也能直接改名。
  const keepTime = !!task && manual === undefined && !auto
  const past = !keepTime && !!due && !relative && (!timestamp || timestamp <= Date.now())
  function description() {
    if (manual !== undefined) return manual ? '已手动设置时间' : '不设提醒'
    if (!auto) return '不设提醒'
    if (relative) return '从保存时开始计时'
    return '星期' + '日一二三四五六'[suggested.getDay()] + ' · ' + when(parsed.due, true)
  }
  function change(value: string) {
    setInput(value)
    setParsed(parseTask(value))
    showError(false)
    if (!value) setLiteral(!!task)
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!title || issue) return
    // 相对时间从按下保存的瞬间开始算。比如输入“半小时后”再编辑五分钟，保存后仍会等满三十分钟。
    const at = relative ? Date.now() + parsed.delay : timestamp
    if (!keepTime && due && (!at || at <= Date.now())) {
      showError(true)
      return
    }
    if (task) send('editTask', task.id, keepTime ? { title } : { title, due: at })
    else send('add', crypto.randomUUID(), { title, due: at })
    saved(title, at)
    close()
  }
  return (
    <dialog
      ref={dialog}
      aria-label={task ? '编辑任务' : '新任务'}
      className="dialog task-dialog"
      onCancel={close}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <form className="card" onSubmit={submit}>
        <div className="row">
          <h2>{task ? '编辑任务' : '添加任务'}</h2>
          <button type="button" onClick={close} aria-label="取消">
            <X size={20} />
          </button>
        </div>
        <div className="phrase">
          <input
            aria-label="任务内容"
            placeholder="试试「明天下午三点提醒我开会」"
            value={input}
            maxLength={80}
            onChange={(e) => change(e.target.value)}
          />
          {!task && !input && (
            <div className="samples">
              {['半小时后取快递', '下周一早上九点开会'].map((s) => (
                <button type="button" key={s} onClick={() => change(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}
          {(parsed.due > 0 || parsed.issue || parsed.title !== input.trim()) && (
            <div className="suggestion" aria-live="polite">
              <Sparkles size={16} />
              <div>
                <strong>{issue || title || '还需要写下任务内容'}</strong>
                {!issue && <small>{keepTime && original ? '保留原提醒时间' : description()}</small>}
              </div>
              <button
                type="button"
                onClick={() => {
                  setLiteral(!literal)
                  if (task && literal) setManual(undefined)
                  showError(false)
                }}
              >
                {literal ? '识别时间' : '用原文'}
              </button>
            </div>
          )}
        </div>
        <div className="remind-at">
          <div className="row">
            <label htmlFor="task-time">
              {auto && manual === undefined ? '提醒时间（已识别）' : '提醒时间（可选）'}
            </label>
            <div className="task-time-actions">
              {due && (
                <button
                  type="button"
                  onClick={() => {
                    setManual('')
                    showError(false)
                  }}
                >
                  清空时间
                </button>
              )}
              {manual !== undefined && (auto || (task && original > 0)) && (
                <button
                  type="button"
                  onClick={() => {
                    setManual(undefined)
                    showError(false)
                  }}
                >
                  {auto ? '恢复识别时间' : '恢复原时间'}
                </button>
              )}
            </div>
          </div>
          <input
            id="task-time"
            aria-label="提醒时间"
            type="datetime-local"
            value={due}
            onChange={(e) => {
              setManual(e.target.value)
              showError(false)
            }}
          />
        </div>
        {(error || past) && (
          <small role="alert" className="over">
            这个时间已过，请选择未来的时间。
          </small>
        )}
        {task?.done && !!due && <small>任务已完成，取消勾选后才会在新时间提醒。</small>}
        <button className="dark" disabled={!title || !!issue || past}>
          {task ? '保存修改' : '保存任务'}
        </button>
      </form>
    </dialog>
  )
}
// 小窝用最新心情选一句回应，心情页按记录顺序展示历史。持久化的是表情索引，调整 moods 的顺序会影响旧记录。
function MoodCard({
  home,
  choose,
  history,
}: {
  home: boolean
  choose: (i: number) => void
  history: () => void
}) {
  const { moods: logs } = useKuro()
  const [latest] = logs
  return (
    <section className="card mood">
      <div className="row">
        <h2>
          <Smile />
          {home ? '今天心情怎么样？' : '心情日记'}
        </h2>
        {home && (
          <button onClick={history} aria-label="心情记录">
            <ChevronRight size={20} />
          </button>
        )}
      </div>
      <div className="faces">
        {moods.map((m, i) => (
          <button key={m} onClick={() => choose(i)}>
            <Face i={i} />
            {m}
          </button>
        ))}
      </div>
      {home ? (
        <div className="note">
          <PawPrint size={17} fill="currentColor" />
          {latest ? words[latest.mood] : '选一个表情，告诉我你今天的心情吧。'}
        </div>
      ) : (
        <div className="logs">
          {!latest ? (
            <p>选一个表情，记下此刻的感受。</p>
          ) : (
            logs.map((l) => (
              <div className="item" key={l.at}>
                <Face i={l.mood} />
                {moods[l.mood]}
                <span>{words[l.mood]}</span>
                <time>{when(l.at, true)}</time>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  )
}
function Toggle({ on, label, toggle }: { on: boolean; label: string; toggle: () => void }) {
  return (
    <button aria-label={label} role="switch" aria-checked={on} className="switch" onClick={toggle}>
      <i />
    </button>
  )
}
// 列表会在新增和删除时重新排序，图标跟随稳定的 ID，避免第 4 项取到不存在的组件。
const reminderIcons = new Map([
  ['water', Droplets],
  ['stretch', Coffee],
  ['eyes', Eye],
])
const intervals = [1, 15, 20, 30, 45, 60, 90, 120]

function Reminders() {
  const { reminders, quiet } = useKuro()
  // undefined 关闭弹窗，null 新增，有对象时编辑原有提醒。
  const [editor, edit] = useState<Reminder | null>()
  return (
    <section className="card reminders">
      <div className="row">
        <h2>
          <Bell />
          生活提醒
        </h2>
        <button className="add" onClick={() => edit(null)}>
          <Plus size={18} />
          添加提醒
        </button>
      </div>
      <p>
        {quiet
          ? '安静陪伴已开启，生活提醒继续计时，暂时不弹出气泡。'
          : '开启后，' + petName + '会按间隔提醒你。调整间隔后重新计时。'}
      </p>
      {reminders.map((r) => {
        const Icon = reminderIcons.get(r.id) ?? Bell
        const set = (enabled: boolean, minutes = r.minutes) =>
          send('reminder', r.id, { enabled, minutes })
        // 非预设值也要留在菜单里，否则原生 select 会错误地显示第一项。
        const options = intervals.includes(r.minutes)
          ? intervals
          : [...intervals, r.minutes].sort((a, b) => a - b)
        return (
          <div className="item setting reminder" key={r.id}>
            <div className={'reminder-icon ' + (r.custom ? 'custom' : r.id)}>
              <Icon size={20} />
            </div>
            <div className="reminder-info">
              <strong>{r.title}</strong>
              <small>{!r.next ? '已关闭' : quiet ? '安静陪伴中' : '下次 ' + when(r.next)}</small>
            </div>
            {r.custom && (
              <button
                className="edit-reminder"
                title="编辑提醒"
                aria-label={'编辑' + r.title}
                onClick={() => edit(r)}
              >
                <Pencil size={16} />
              </button>
            )}
            <select
              aria-label={r.title + '间隔'}
              value={r.minutes}
              onChange={(e) =>
                e.target.value === 'custom' ? edit(r) : set(!!r.next, +e.target.value)
              }
            >
              {options.map((n) => (
                <option key={n} value={n}>
                  每 {n} 分钟
                </option>
              ))}
              {r.custom && <option value="custom">自定义间隔…</option>}
            </select>
            <Toggle on={!!r.next} toggle={() => set(!r.next)} label={r.title} />
          </div>
        )
      })}
      {editor !== undefined && (
        <ReminderEditor reminder={editor ?? undefined} close={() => edit(undefined)} />
      )}
    </section>
  )
}
// 公历生日允许留空。月日分开选择，切换月份时把超出的日期收回到当月最后一天。
function Birthday() {
  const { birthday = '' } = useKuro()
  const [month, day] = birthday.split('-').map(Number)
  function set(m: number, d: number) {
    const last = new Date(2000, m, 0).getDate()
    send(
      'birthday',
      undefined,
      m ? [m, Math.min(d || 1, last)].map((x) => String(x).padStart(2, '0')).join('-') : '',
    )
  }
  return (
    <div className="item setting">
      <Cake />
      <strong>我的生日</strong>
      <span>选填，只在本机保存月日</span>
      <select aria-label="生日月份" value={month || 0} onChange={(e) => set(+e.target.value, day)}>
        <option value={0}>未设置</option>
        {Array.from({ length: 12 }, (_, i) => (
          <option key={i} value={i + 1}>
            {i + 1} 月
          </option>
        ))}
      </select>
      {month > 0 && (
        <select aria-label="生日日期" value={day} onChange={(e) => set(month, +e.target.value)}>
          {Array.from({ length: new Date(2000, month, 0).getDate() }, (_, i) => (
            <option key={i} value={i + 1}>
              {i + 1} 日
            </option>
          ))}
        </select>
      )}
    </div>
  )
}
// 普通偏好由共享状态管理。开机自启的读写要经过系统 API，界面显示的是主进程读回的 loginStatus。
function Settings({ now }: { now: Date }) {
  const s = useKuro()
  const outfit = outfitFor(now, s)
  const volume = s.volume ?? defaultVolume
  return (
    <section className="card">
      <h2>
        <Settings2 />
        陪伴设置
      </h2>
      {s.loginStatus && (
        <div className="item setting">
          <Power />
          <strong>开机自启</strong>
          <span aria-live="polite">
            {s.loginStatus.pending
              ? '请在系统设置的「登录项与扩展」中允许 Kuro'
              : s.loginStatus.error
                ? '操作未成功，请检查系统设置中的 Kuro 登录项'
                : '登录 Mac 后自动启动，不打开小窝'}
          </span>
          <Toggle
            on={s.loginStatus.enabled}
            toggle={() => send('login', undefined, !s.loginStatus?.enabled)}
            label="开机自启"
          />
        </div>
      )}
      {api && (
        <div className="item setting">
          <Sunrise />
          <strong>晨间简报</strong>
          <span>05:00–11:59，上午开机可补发</span>
          <input
            type="time"
            aria-label="简报时间"
            className="morning-time"
            min="05:00"
            max="11:59"
            title="可选时间为 05:00 至 11:59"
            value={s.morningTime ?? defaultMorning}
            onChange={(e) => {
              if (validMorning(e.target.value)) send('morningTime', undefined, e.target.value)
            }}
          />
          <Toggle
            on={s.morning !== false}
            toggle={() => send('morning', undefined, s.morning === false)}
            label="晨间简报"
          />
        </div>
      )}
      {s.calendarStatus && (
        <div className="item setting">
          <CalendarDays />
          <strong>Mac 日历</strong>
          <span aria-live="polite">
            {
              {
                off: '只读同步至简报，提前 10 分钟提醒',
                loading: '正在连接，请在系统弹窗中选择…',
                ready: '已连接 · 全天日程只在简报展示',
                denied: '请在系统设置 → 隐私与安全性 → 日历中允许完全访问',
                writeOnly: '仅添加权限无法读取，请允许完全访问',
                unrequested: '关闭后重新开启以申请日历权限',
                missing: '日历工具缺失，请安装命令行工具后重新构建',
                error: '暂时无法读取日历，稍后自动重试',
              }[s.calendarStatus]
            }
          </span>
          <Toggle
            label="Mac 日历"
            on={!!s.calendarEnabled}
            toggle={() => send('calendarEnabled', undefined, !s.calendarEnabled)}
          />
        </div>
      )}
      <div className="item setting">
        <Shirt />
        <strong>每日换装</strong>
        <span>{outfit ? '今天穿' + outfit.name : '保留大壮的红项圈造型'}</span>
        <Toggle
          on={!!outfit}
          toggle={() => send('dailyOutfit', undefined, !outfit)}
          label="每日换装"
        />
      </div>
      {outfit && (
        <>
          {api && (
            <div className="item setting">
              <CloudSun />
              <strong>天气穿搭</strong>
              <span>
                {s.weatherOutfit !== false && s.outfitForecast
                  ? `北京 · ${s.outfitForecast.condition} · ${s.outfitForecast.low}～${s.outfitForecast.high}°C${s.outfitForecast.stale ? '（缓存）' : ''}`
                  : '跟随北京预报，离线时按星期换装'}
              </span>
              <Toggle
                on={s.weatherOutfit !== false}
                toggle={() => send('weatherOutfit', undefined, s.weatherOutfit === false)}
                label="天气穿搭"
              />
            </div>
          )}
          <div className="item setting">
            <Sparkles />
            <strong>节日限定</strong>
            <span>春节穿唐装，圣诞戴鹿角，生日戴派对帽</span>
            <Toggle
              on={s.festiveOutfit !== false}
              toggle={() => send('festiveOutfit', undefined, s.festiveOutfit === false)}
              label="节日限定"
            />
          </div>
          {s.festiveOutfit !== false && <Birthday />}
        </>
      )}
      {api && (
        <div className="item setting">
          <MoonStar />
          <strong>自动入睡</strong>
          <span>Mac 闲置时打盹，动动鼠标或按键就醒</span>
          <select
            aria-label="自动入睡"
            value={s.napMinutes ?? defaultNap}
            onChange={(event) => send('napMinutes', undefined, Number(event.target.value))}
          >
            {napChoices.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes ? minutes + ' 分钟后' : '关闭'}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="item setting">
        <Moon />
        <strong>安静陪伴</strong>
        <span>让小狗打盹，保留任务提醒</span>
        <Toggle on={s.quiet} toggle={() => send('quiet', undefined, !s.quiet)} label="安静陪伴" />
      </div>
      <div className="item setting">
        <Volume2 />
        <strong>提示音</strong>
        <span>{s.quiet ? '安静陪伴期间自动静音' : '新消息和任务到期时播放'}</span>
        <Toggle
          on={s.sound !== false}
          toggle={() => send('sound', undefined, s.sound === false)}
          label="提示音"
        />
      </div>
      <div className="item setting">
        <Volume2 />
        <strong>提示音量</strong>
        <span>{volume}%</span>
        <input
          type="range"
          aria-label="提示音量"
          min="5"
          max="100"
          step="5"
          value={volume}
          onChange={(e) => send('volume', undefined, +e.target.value)}
        />
        <button className="audition" onClick={() => void chime('mail', volume)}>
          试听消息音
        </button>
        <button className="audition" onClick={() => void chime('task', volume)}>
          试听任务音
        </button>
      </div>
      {api && (
        <>
          <div className="item setting">
            <PawPrint />
            <strong>显示桌宠</strong>
            <span>拖动换位置，双击打开小窝，右键看菜单</span>
            <Toggle
              on={s.visible}
              toggle={() => send('visible', undefined, !s.visible)}
              label="显示桌宠"
            />
          </div>
          {s.mirrorStatus && (
            <>
              <div className="item setting">
                <Fullscreen />
                <strong>全屏时显示</strong>
                <span>其他应用进入全屏时，大壮也跟着你</span>
                <Toggle
                  on={s.showInFullScreen !== false}
                  toggle={() => send('showInFullScreen', undefined, s.showInFullScreen === false)}
                  label="全屏时显示"
                />
              </div>
              <div className="item setting">
                <Cast />
                <strong>投屏时自动隐藏</strong>
                <span aria-live="polite">
                  {s.mirrorStatus === 'mirrored'
                    ? '正在镜像，已隐藏桌宠并暂停提示音'
                    : s.mirrorStatus === 'checking'
                      ? '正在检查屏幕镜像…'
                      : s.mirrorStatus === 'error'
                        ? '检测失败，暂时隐藏，正在重试'
                        : '仅在屏幕镜像时生效，扩展屏照常显示'}
                </span>
                <Toggle
                  on={!!s.hideOnMirror}
                  toggle={() => send('hideOnMirror', undefined, !s.hideOnMirror)}
                  label="投屏时自动隐藏"
                />
              </div>
            </>
          )}
          <div className="item setting">
            <Settings2 />
            <strong>桌宠大小</strong>
            <span>{s.size} px</span>
            <input
              type="range"
              min="124"
              max="300"
              step="4"
              value={s.size}
              aria-label="桌宠大小"
              onChange={(e) => send('size', undefined, +e.target.value)}
            />
          </div>
        </>
      )}
      <p>
        个人数据只保存在本机。{api && '简报用' + weatherCity.name + '市区固定坐标联网查询天气。'}
        {api ? '关闭小窝后仍能提醒，退出桌宠后停止。' : '网页预览需要保持页面打开。'}
      </p>
    </section>
  )
}
// 小窝外壳负责导航、弹窗和页面间协作。page、report、modal 只影响这个窗口，任务和已读记录则需要跨窗口同步。
function Panel() {
  const [page, go] = useState<Page>('home')
  const [report, select] = useState<Report | null>()
  const unread = useUnread()
  // 只记正在编辑的 ID，每次从快照拿最新任务，桌宠上的推迟或完成会同步到表单。
  const [modal, show] = useState<{ id?: string }>()
  const { quiet, tasks, naturalRest } = useKuro()
  const editing = modal?.id ? tasks.find((t) => t.id === modal.id) : undefined
  const [confirmation, confirmTask] = useState('')
  useEffect(() => {
    if (!confirmation) return
    const timer = setTimeout(() => confirmTask(''), 3500)
    return () => clearTimeout(timer)
  }, [confirmation])
  const [now, clock] = useState(new Date())
  const { pose, replay, play, mode, choose, touch, stroke, since } = usePose()
  const [seconds, count] = useState(0)
  const h = now.getHours()
  const greeting =
    h < 5 ? '夜深啦' : h < 11 ? '早上好' : h < 14 ? '中午好' : h < 18 ? '下午好' : '晚上好'
  const breathing = pose === 'breathe'
  const sleeping = mode === 'sleep' || naturalRest === 'sleep'
  const playing = mode === 'play'
  useEffect(() => {
    const timer = setInterval(() => clock(new Date()), 10000)
    // 来自托盘或桌宠的导航也会到这里。先按 ID 获取报告，成功后才标成已读，文件缺失时保留重试机会。
    api?.onPage((p, id) => {
      clock(new Date())
      const next = p === 'inbox' && id ? api?.report(id) : undefined
      select(next)
      if (next) send('readMail', next.id)
      document.querySelector('.panel')?.scrollTo(0, 0)
      show(undefined)
      go(p)
    })
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!breathing) return
    const start = Date.now()
    count(0)
    const timer = setInterval(() => count(Math.floor((Date.now() - start) / 1000)), 250)
    return () => clearInterval(timer)
  }, [breathing])
  function hug() {
    play('hug', 3400)
    api?.play()
  }
  const home = page === 'home'
  return (
    <div className="panel">
      <header className={api ? 'mac' : ''}>
        <button className="logo" onClick={() => go('home')}>
          <img src={portrait} alt="" />
          {petName}
        </button>
        <nav>
          {nav.map(([key, name, Icon]) => (
            <button
              key={key}
              className={page === key ? 'active' : ''}
              onClick={() => {
                select(undefined)
                go(key)
              }}
            >
              <Icon size={17} />
              {name}
              {key === 'inbox' && unread.length > 0 && <i aria-label="有未读报告" />}
            </button>
          ))}
        </nav>
        <div className="tools">
          <button
            className={quiet ? 'active' : ''}
            aria-label="安静陪伴"
            title="安静陪伴"
            aria-pressed={quiet}
            onClick={() => send('quiet', undefined, !quiet)}
          >
            <Moon />
          </button>
          <button
            className={page === 'settings' ? 'active' : ''}
            onClick={() => go('settings')}
            aria-label="设置"
          >
            <Settings2 />
          </button>
        </div>
      </header>
      <main className={home ? 'home' : 'inner'}>
        {home && (
          <div className="hero">
            <div className="intro">
              <div className="date">
                <CalendarDays size={16} />
                {now.getMonth() + 1} 月 {now.getDate()} 日 <b>·</b>{' '}
                {'星期' + '日一二三四五六'[now.getDay()]}
                <button
                  className="morning-link"
                  onClick={() => {
                    clock(new Date())
                    send('readMorning')
                    go('morning')
                  }}
                >
                  <Sunrise size={16} />
                  晨间简报
                  <ChevronRight size={13} />
                </button>
              </div>
              <h1>
                {breathing ? (seconds % 8 < 4 ? '慢慢吸气' : '轻轻呼气') : greeting + '呀！'}{' '}
                <PawPrint fill="currentColor" />
              </h1>
              <p>
                {breathing
                  ? '跟着我的节奏  ·  还剩 ' + Math.max(0, 56 - seconds) + ' 秒'
                  : pose === 'hug'
                    ? '给你一个大大的拥抱，辛苦啦。'
                    : pose in reactions
                      ? reactions[pose as Reaction][1]
                      : pose === 'cheer'
                        ? '又完成一件事，真棒！'
                        : pose === 'sleep' || (pose === 'idle' && sleeping)
                          ? '呼噜呼噜……摸摸头就能叫醒我。'
                          : pose === 'idle' && naturalRest === 'drowsy'
                            ? '有点困了……让我眯一会儿。'
                            : pose === 'play'
                              ? '接住啦！点我再抛一次吧。'
                              : quiet
                                ? '我就在这里，安静地陪着你。'
                                : '我是' + petName + '，今天也陪着你。'}
              </p>
              <div className="actions">
                <button className="dark" onClick={hug}>
                  <Heart size={17} fill="#f7a79b" stroke="#f7a79b" />
                  抱抱我
                </button>
                <button
                  className="light toy"
                  aria-pressed={playing}
                  onClick={() => choose(playing ? (quiet ? 'sleep' : 'idle') : 'play')}
                >
                  <Volleyball size={18} />
                  {playing ? '收球' : '玩球'}
                </button>
                <button
                  className="light nap"
                  aria-pressed={sleeping}
                  onClick={() => choose(sleeping ? 'idle' : 'sleep')}
                >
                  {sleeping ? <Sun size={17} /> : <MoonStar size={17} />}
                  {sleeping ? '叫醒' : '睡觉'}
                </button>
                <button
                  className="light"
                  onClick={() => {
                    count(0)
                    play(breathing ? null : 'breathe', 56000)
                  }}
                >
                  <Wind size={18} />
                  {breathing ? '结束练习' : '一起呼吸'}
                </button>
              </div>
            </div>
            <Puppy pose={pose} replay={replay} since={since} onTouch={touch} onStroke={stroke} />
          </div>
        )}
        <div className="grid">
          {(home || page === 'tasks') && (
            <TaskList
              home={home}
              open={(id) => {
                confirmTask('')
                show({ id })
              }}
            />
          )}
          {(home || page === 'mood') && (
            <MoodCard
              home={home}
              history={() => go('mood')}
              choose={(i) => {
                send('mood', undefined, i)
                hug()
              }}
            />
          )}
          {page === 'morning' && (
            <Briefing now={now} home={() => go('home')} tasks={() => go('tasks')} />
          )}
          {page === 'reminders' && <Reminders />}
          {page === 'developer' && api && <Developer />}
          {page === 'settings' && <Settings now={now} />}
          {page === 'inbox' && <Inbox report={report} />}
        </div>
      </main>
      {modal && (!modal.id || editing) && (
        <TaskEditor
          task={editing}
          close={() => show(undefined)}
          saved={(title, due) => {
            if (home && due && localDay(new Date(due)) > localDay(new Date()))
              confirmTask((editing ? '已更新 ' : '已添加 ') + title + ' · ' + when(due, true))
          }}
        />
      )}
      {!modal && home && confirmation && (
        <div role="status" className="task-saved">
          <Check size={16} />
          <span>{confirmation}</span>
          <button
            onClick={() => {
              go('tasks')
              confirmTask('')
            }}
          >
            查看任务
          </button>
        </div>
      )}
      <Alert />
    </div>
  )
}
createRoot(document.getElementById('root')!).render(floating ? <Floating /> : <Panel />)
