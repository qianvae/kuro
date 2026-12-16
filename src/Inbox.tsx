import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  BriefcaseBusiness,
  ChevronRight,
  ExternalLink,
  Mail,
  Newspaper,
  Star,
  MailCheck,
} from 'lucide-react'
import { api, send, useKuro, type Report, type Letter } from './store'

const names = { news: '技术资讯日报', jobs: '天津招聘周报' }

export function useUnread() {
  const { mail = [], readMail = [] } = useKuro()
  const read = new Set(readMail)
  return mail.filter((m) => !read.has(m.id))
}

export function useDelivery(available: boolean) {
  const letters = useUnread()
  const [deferred, defer] = useState<string[]>([])
  const [finished, finish] = useState<string[]>([])
  // Delivery order follows arrival, even when a delayed report carries an older date.
  const next = letters.filter((item) => !deferred.includes(item.id)).sort((a, b) => b.at - a.at)[0]
  const active = available && next && !finished.includes(next.id) ? next : undefined
  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => finish((ids) => [...ids, active.id]), 15000)
    return () => clearTimeout(timer)
  }, [active?.id])
  return { next, active, later: () => defer((ids) => [...ids, next.id]) }
}

export function MailTip({
  next,
  later,
  count,
}: {
  next: Letter
  later: () => void
  count: number
}) {
  const Icon = next.kind === 'news' ? Newspaper : Mail
  return (
    <aside className={'alert mail-delivery ' + next.kind}>
      <strong>
        <Icon size={18} />
        <span>
          {names[next.kind]}到啦{count > 1 ? ' · ' + count + ' 封未读' : ''}
        </span>
      </strong>
      <p>
        {next.date} · {next.count} {next.kind === 'jobs' ? '个岗位' : '条资讯'}
      </p>
      <div>
        <button onClick={() => api?.page('inbox', next.id)}>查看报告</button>
        <button onClick={later}>稍后看</button>
      </div>
    </aside>
  )
}

function StarButton({ id }: { id: string }) {
  const starred = useKuro().starredMail?.includes(id) ?? false
  return (
    <button
      className="mail-star"
      aria-pressed={starred}
      aria-label={starred ? '取消收藏' : '收藏报告'}
      title={starred ? '取消收藏' : '收藏报告'}
      onClick={() => send('starMail', id)}
    >
      <Star size={18} fill={starred ? 'currentColor' : 'none'} />
    </button>
  )
}

function Reading({ report }: { report: Report }) {
  const [failed, setFailed] = useState<number>()
  const news = report.kind === 'news'
  return (
    <article className="letter">
      <h2>
        {names[report.kind]}
        <time>{report.date}</time>
        <StarButton id={report.id} />
      </h2>
      <div className="digest">{report.summary}</div>
      {(news ? ['AI', '前端', 'Node.js'] : ['岗位详情']).map((section) => {
        const items = report.items
          .map((item, index) => ({ ...item, index }))
          .filter((i) => !news || i.section === section)
        if (!news && !items.length) return null
        return (
          <section key={section}>
            <h3>{section}</h3>
            {!items.length && <p>本期暂无新资讯</p>}
            {items.map(({ index, title, detail, url }) => (
              <div className="story" key={index}>
                <strong>{title}</strong>
                <p>{detail}</p>
                <button
                  title={url}
                  onClick={async () =>
                    setFailed((await api?.source(report.id, index)) ? undefined : index)
                  }
                >
                  {news ? '阅读原文' : '查看招聘详情'} · {new URL(url).hostname}
                  <ExternalLink size={14} />
                </button>
                {failed === index && <p role="alert">未能打开链接，请复制到浏览器打开。{url}</p>}
              </div>
            ))}
          </section>
        )
      })}
    </article>
  )
}

export function Inbox({ report }: { report: Report | null | undefined }) {
  const { mail = [], readMail = [], starredMail = [] } = useKuro()
  const unread = useUnread()
  const [filter, setFilter] = useState('全部')
  const list =
    filter === '未读'
      ? unread
      : filter === '收藏'
        ? mail.filter((m) => starredMail.includes(m.id))
        : mail
  if (report !== undefined)
    return (
      <section className="card inbox">
        <button className="back" onClick={() => api?.page('inbox')}>
          <ArrowLeft size={16} /> 返回收件箱
        </button>
        {report ? (
          <Reading key={report.id} report={report} />
        ) : (
          <p>无法读取报告，请返回收件箱重试。</p>
        )}
      </section>
    )
  return (
    <section className="card inbox">
      <h2>
        <Mail />
        收件箱{unread.length > 0 && <span className="count">{unread.length} 封未读</span>}
      </h2>
      {!!mail.length && (
        <div className="mail-filters">
          {['全部', '未读', '收藏'].map((label) => (
            <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>
              {label}
            </button>
          ))}
          {!!unread.length && (
            <button
              className="read-all"
              onClick={() =>
                send(
                  'readBatch',
                  undefined,
                  unread.map((m) => m.id),
                )
              }
            >
              <MailCheck size={16} />
              全部已读
            </button>
          )}
        </div>
      )}
      {!!mail.length && !list.length && (
        <div className="empty">
          {filter === '收藏' ? '点击星标，把想留着看的报告收藏在这里。' : '来信都读完啦。'}
        </div>
      )}
      {!mail.length && (
        <div className="empty">
          <Mail size={34} />
          <strong>还没有来信</strong>
          <span>天津招聘周报和技术资讯日报到了，我会提醒你。</span>
        </div>
      )}
      {list.map(({ id, kind, date, summary, count }) => {
        const Icon = kind === 'news' ? Newspaper : BriefcaseBusiness
        return (
          <div className="mail-row" key={id}>
            <button className={'envelope ' + kind} onClick={() => api?.page('inbox', id)}>
              <Icon size={22} />
              <span>
                <strong>
                  {names[kind]}
                  {!readMail.includes(id) && <i aria-label="未读" />}
                </strong>
                <time>
                  {date} · {count} {kind === 'news' ? '条资讯' : '个岗位'}
                </time>
                <span>{summary}</span>
              </span>
              <ChevronRight size={18} />
            </button>
            <StarButton id={id} />
          </div>
        )
      })}
    </section>
  )
}
