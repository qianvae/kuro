/** 本地通道检测、模拟提醒、收到真实 Stop 三种状态要分开，尤其不能把自测显示成已完成信任。 */
import { useEffect, useState } from 'react'
import { Terminal, BellRing } from 'lucide-react'
import { api, useKuro, type CodexJob, type CodexResult, type State } from './store'
import './codex.css'

// 轮次在大壮启动之前开始时，可能只收到 Stop。此时不能虚构耗时。
function duration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  return parts.map((n) => String(n).padStart(2, '0')).join(':')
}

function WorkList({ jobs, visible }: { jobs: CodexJob[]; visible: boolean }) {
  const [now, setNow] = useState(Date.now)
  const active = jobs.some((job) => job.status !== 'replied' && job.started !== undefined)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!active || !visible) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active, visible])
  if (!jobs.length) return null
  return (
    <div className="codex-jobs">
      <div className="row">
        <strong>Codex 任务</strong>
        <span>{jobs.filter((j) => j.status !== 'replied').length} 个进行中</span>
      </div>
      <ul>
        {jobs.map((job) => (
          <li key={job.id} className={job.status}>
            <b title={job.project}>{job.project || 'Codex'}</b>
            <small>#{job.id}</small>
            <span>
              {{ running: '正在执行', waiting: '等待确认', replied: '有新回复' }[job.status]}
            </span>
            <time>
              {job.started === undefined ? '—' : duration((job.finished ?? now) - job.started)}
            </time>
          </li>
        ))}
      </ul>
      <div className="row">
        <p>
          {error
            ? '打开失败，请手动切回 Codex'
            : jobs[0].status === 'waiting'
              ? '请到 Codex 核实是否仍需授权。'
              : '计时包含等待时间，已回复记录保留 30 分钟。'}
        </p>
        <button onClick={async () => setError((await api!.codex('open')) !== 'ok')}>
          打开 Codex
        </button>
      </div>
    </div>
  )
}

export function CodexLink({ panelVisible }: { panelVisible: boolean }) {
  const { lastStop, codexJobs = [], quiet, sound, visible } = useKuro()
  const [status, setStatus] = useState<CodexResult>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  async function run(op: 'check' | 'test' | 'install' | 'remove') {
    setBusy(true)
    setNotice('')
    try {
      const next = await api!.codex(op)
      setStatus(next)
      if (next === 'ready' && op === 'test')
        setNotice(
          quiet
            ? '测试已送达，安静陪伴期间不弹窗、不响铃。'
            : sound === false
              ? '测试已送达，提示音已关闭。'
              : visible
                ? '测试已送达。'
                : '测试已送达，桌宠已隐藏。',
        )
      if (next === 'ready' && op === 'check') setNotice('本地收发正常。')
    } catch {
      setStatus('error')
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void run('check')
  }, [])
  // 收到新回复后，不再展示上一次测试的提示。
  useEffect(() => setNotice(''), [lastStop])
  const online = status === 'ready' || status === 'basic'
  const label = !status
    ? '检测中'
    : status === 'off'
      ? '未启用'
      : online
        ? lastStop
          ? '已收到 Codex 事件'
          : '本地通道可用'
        : status === 'repair'
          ? '脚本需修复'
          : '检测失败'
  return (
    <section className="codex-link">
      <div className="row">
        <strong>
          <Terminal size={17} />
          Codex 联动
        </strong>
        <span className={online ? 'ready' : ''}>{label}</span>
      </div>
      <p>
        {status === 'off'
          ? '启用用户级 Hooks，跟踪各目录的 Codex 任务。仅传事件、目录简称和匿名摘要。'
          : status === 'basic'
            ? '当前仅有回复提醒。升级后请在 Codex 审阅新增的 5 条 Hook。'
            : status === 'error'
              ? '请检查 hooks.json、系统 Python 3 和本地目录权限。'
              : status === 'repair'
                ? '脚本缺失或内容已改变，请修复后再检测。'
                : online && lastStop
                  ? '上次收到回复提醒 · ' + new Date(lastStop).toLocaleString('zh-CN')
                  : '请在 Codex 的 Hooks 设置中审阅大壮的脚本，再发一条消息验证。'}
      </p>
      <div className="codex-tools">
        {(status === 'off' || status === 'basic' || status === 'repair') && (
          <button disabled={busy} onClick={() => run('install')}>
            {status === 'repair' ? '修复脚本' : status === 'basic' ? '升级联动' : '启用联动'}
          </button>
        )}
        <button disabled={busy} onClick={() => run('check')}>
          检测连接
        </button>
        {online && (
          <button disabled={busy} onClick={() => run('test')}>
            测试提醒
          </button>
        )}
        {!!status && status !== 'off' && (
          <button disabled={busy} className="unlink" onClick={() => run('remove')}>
            解除联动
          </button>
        )}
      </div>
      {online && <WorkList jobs={codexJobs} visible={panelVisible} />}
      {notice && <p role="status">{notice}</p>}
    </section>
  )
}

export function CodexTip({ tip }: { tip: NonNullable<State['codexTip']> }) {
  const [error, fail] = useState(false)
  return (
    <aside className="alert codex-tip">
      <strong>
        <BellRing size={16} />
        <span>
          {tip.test
            ? 'Codex 测试提醒'
            : tip.approval
              ? '请检查 Codex 授权请求'
              : 'Codex 有新回复啦'}
        </span>
      </strong>
      <p>
        {error ? (
          '打开失败，请手动切回 Codex'
        ) : tip.test ? (
          '大壮收到测试消息了！'
        ) : (
          <>
            <span>{tip.project || 'Codex'}</span>
            {tip.duration !== undefined && <time>{duration(tip.duration)}</time>}
          </>
        )}
      </p>
      <div>
        {!tip.test && (
          <button onClick={async () => fail((await api!.codex('open')) !== 'ok')}>
            打开 Codex
          </button>
        )}
        <button onClick={() => void api!.codex('dismiss')}>知道了</button>
      </div>
    </aside>
  )
}
