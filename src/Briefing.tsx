/**
 * 简报有两个入口。MorningTip 用于桌面气泡，Briefing 用于小窝全文。任务和报告直接读取共享状态，
 * 天气独立异步加载，所以即便网络较慢，用户仍能先查看或完成任务。
 */
import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  BriefcaseBusiness,
  Check,
  CalendarDays,
  ChevronRight,
  Cloud,
  CloudRain,
  CloudSnow,
  CloudSun,
  ListChecks,
  Newspaper,
  RefreshCw,
  Sun,
  Sunrise,
} from 'lucide-react'
import { api, send, useKuro, type Forecast, type Letter, type Task } from './store'
import { dayKey, latestReport, todaysTasks, weatherCity } from '../desktop/briefing.mjs'
import './briefing.css'

const time = (at: number) =>
  new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })

// 日期、重试次数或窗口重新可见都会触发查询。active 只控制是否接收结果，避免上一次请求覆盖新页面。
function useForecast(day: string) {
  const [result, setResult] = useState<Forecast | null>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    setResult(undefined)
    if (api && !document.hidden)
      api
        .weather()
        .then((value) => {
          if (active) setResult(value)
        })
        .catch(() => {
          if (active) setResult(null)
        })
    else setResult(null)
    const resumed = () => {
      if (!document.hidden) retry((n) => n + 1)
    }
    document.addEventListener('visibilitychange', resumed)
    return () => {
      document.removeEventListener('visibilitychange', resumed)
      active = false
    }
  }, [day, attempt])
  return { result, refresh: () => retry((n) => n + 1) }
}

export function MorningTip() {
  const now = new Date()
  const { tasks } = useKuro()
  const count = todaysTasks(tasks, now).length
  const { result } = useForecast(dayKey(now))
  return (
    <aside className="alert morning-tip">
      <strong>
        <Sunrise size={18} />
        早安，晨间简报到啦
      </strong>
      <p>
        {weatherCity.name}
        {result
          ? `${result.condition} ${result.low}～${result.high}°C`
          : result === null
            ? '天气暂不可用'
            : '天气查询中'}
        {' · '}
        {count ? count + ' 件待办' : '今天暂无待办'}
      </p>
      <div>
        <button onClick={() => api?.page('morning')}>查看简报</button>
        <button onClick={() => send('closeMorning')}>收起</button>
      </div>
    </aside>
  )
}

function Weather({ day }: { day: string }) {
  const { result, refresh } = useForecast(day)
  if (!result)
    return (
      <div className="forecast">
        <strong>
          <Cloud size={22} />
          {weatherCity.name}天气
        </strong>
        {!api ? (
          '桌面版可查看预报'
        ) : result === undefined ? (
          '正在获取预报…'
        ) : (
          <button onClick={refresh}>
            暂时无法获取 · 重试 <RefreshCw size={13} />
          </button>
        )}
      </div>
    )
  const { condition, low, high, chance, at, stale } = result
  const Icon = /雨/.test(condition)
    ? CloudRain
    : /雪/.test(condition)
      ? CloudSnow
      : condition === '晴'
        ? Sun
        : condition === '阴'
          ? Cloud
          : CloudSun
  return (
    <div className="forecast">
      <strong>
        <Icon size={24} />
        {weatherCity.name} · {condition}
      </strong>
      <b>
        {low}～{high}°C{chance !== null && <span>降水概率 {chance}%</span>}
      </b>
      <div>
        <button onClick={() => api?.forecastSource()}>Open-Meteo</button> · {time(at)}{' '}
        {stale ? '缓存' : '更新'}
        {stale && (
          <button aria-label="重试天气" onClick={refresh}>
            <RefreshCw size={12} />
          </button>
        )}
      </div>
    </div>
  )
}

// 这里只展示最新报告的摘要。点开后由 Panel 读取全文并标为已读，浏览简报本身不改变未读状态。
function ReadingTip({ kind, day }: { kind: Letter['kind']; day: string }) {
  const { mail = [], readMail = [] } = useKuro()
  const report: Letter | undefined = latestReport(mail, kind, day)
  const jobs = kind === 'jobs'
  const Icon = jobs ? BriefcaseBusiness : Newspaper
  const name = jobs ? '天津招聘' : '技术资讯'
  return (
    <section className={'brief-block ' + kind}>
      <h3>
        <Icon size={19} />
        {name}
        {report && !readMail.includes(report.id) && <i aria-label="未读" />}
      </h3>
      {report ? (
        <button className="brief-report" onClick={() => api?.page('inbox', report.id)}>
          <span>
            {report.date === day ? '今天' : report.date} · {report.count}{' '}
            {jobs ? '个岗位' : '条资讯'} <ChevronRight size={16} />
          </span>
          <p>{report.summary}</p>
        </button>
      ) : (
        <p>{jobs ? '本周还没有收到招聘报告。' : '日报送到后，导读会出现在这里。'}</p>
      )}
    </section>
  )
}

// 任务列表由快照推导，最多展示前五项。完成任务仍发送 done，主进程会一并清理对应提醒。
export function Briefing({ now, home, tasks }: { now: Date; home: () => void; tasks: () => void }) {
  const state = useKuro()
  const pending: Task[] = todaysTasks(state.tasks, now)
  const day = dayKey(now)
  const count = pending.length
  const overdue = pending.filter((t) => t.due && t.due < now.getTime()).length
  return (
    <article className="briefing">
      <div className="brief-banner">
        <div>
          <button className="brief-back" onClick={home}>
            <ArrowLeft size={15} />
            回到小窝
          </button>
          <h1>晨间简报</h1>
          <p>
            {now.getMonth() + 1} 月 {now.getDate()} 日 · 星期{'日一二三四五六'[now.getDay()]}
            {' · '}
            {count ? '今天还有 ' + count + ' 件事，慢慢来。' : '今天的时间，留一点给自己吧。'}
          </p>
        </div>
        <Weather day={day} />
      </div>
      {state.calendarEnabled && (
        <section className="brief-block agenda">
          <h3>
            <CalendarDays size={19} />
            今日日程<span className="count">{state.agenda?.length ?? 0}</span>
          </h3>
          {state.calendarStatus !== 'ready' ? (
            <p>
              {state.calendarStatus === 'loading'
                ? '正在读取日历…'
                : '日历暂不可用，请检查陪伴设置中的 Mac 日历。'}
            </p>
          ) : !state.agenda?.length ? (
            <p>今天没有日程。</p>
          ) : (
            state.agenda.map(({ title, start, end, allDay }, index) => {
              const active = !allDay && start <= +now && +now < end
              // 跨天事件写出真实月日，长假或多日会议的结束日期可能远在明天之后。
              const stamp = (at: number) =>
                dayKey(new Date(at)) === day
                  ? time(at)
                  : dayKey(new Date(at)).slice(5) + ' ' + time(at)
              const label = allDay ? '全天' : stamp(start) + ' – ' + stamp(end)
              return (
                <div key={index} className="item">
                  <time>{label}</time>
                  <span>{title}</span>
                  {active ? <b>进行中</b> : end <= +now && <small>已结束</small>}
                </div>
              )
            })
          )}
        </section>
      )}
      <div className="brief-content">
        <section className="brief-block brief-tasks">
          <h3>
            <ListChecks size={20} />
            今日待办<span className="count">{count}</span>
            <button onClick={tasks}>
              全部任务
              <ChevronRight size={15} />
            </button>
          </h3>
          {overdue > 0 && <p className="late-count">{overdue} 件已过提醒时间</p>}
          {!count && (
            <div className="brief-empty">
              <Check size={24} />
              没有未完成的待办
            </div>
          )}
          {pending.slice(0, 5).map(({ id, title, due }) => (
            <div key={id} className="item">
              <button
                className="check"
                aria-label={'完成' + title}
                onClick={() => send('done', id)}
              />
              <span>{title}</span>
              <time className={due && due < now.getTime() ? 'over' : ''}>
                {!due
                  ? '未定时'
                  : dayKey(new Date(due)) === day
                    ? time(due)
                    : dayKey(new Date(due)).slice(5) + ' ' + time(due)}
              </time>
            </div>
          ))}
          {count > 5 && (
            <button className="brief-more" onClick={tasks}>
              另有 {count - 5} 件待办
              <ChevronRight size={14} />
            </button>
          )}
        </section>
        <div className="brief-reading">
          <ReadingTip day={day} kind="jobs" />
          <ReadingTip day={day} kind="news" />
        </div>
      </div>
    </article>
  )
}
