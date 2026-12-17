/** 桌面版开发工作台。项目列表随偏好保存，Git 摘要只活在可见页面中。 */
import { useEffect, useState } from 'react'
import {
  ChevronDown,
  CodeXml,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react'
import { api, useKuro, type GitStatus } from './store'
import { CodexLink } from './Codex'
import portrait from '../art/kuro.png'
import './developer.css'

function upstream(s: GitStatus) {
  if (!s.upstream) return '未关联上游'
  if (s.ahead === null || s.behind === null) return '上游状态未知'
  return (
    [s.ahead && '领先 ' + s.ahead, s.behind && '落后 ' + s.behind].filter(Boolean).join(' · ') ||
    '与上游一致'
  )
}

function Project({
  folder,
  enabled,
  refresh,
  remove,
}: {
  folder: string
  enabled: boolean
  refresh: number
  remove: () => void
}) {
  const name = folder.split('/').pop()
  const [result, setResult] = useState<{ status?: GitStatus; error?: string }>({})
  const [confirm, ask] = useState(false)
  const [expanded, expand] = useState(false)
  const s = result.status
  const latest = s?.history[0]
  useEffect(() => {
    if (!enabled) {
      setResult({})
      expand(false)
      return
    }
    // 用户可能在 Git 返回之前关掉页面、暂停监控或移除项目。让过期结果失效。
    let current = true
    api!
      .project('inspect', folder)
      .then((data) => {
        if (current) setResult(data)
      })
      .catch(() => {
        if (current) setResult({ error: '无法读取项目，请重试' })
      })
    return () => {
      current = false
    }
  }, [enabled, folder, refresh])
  return (
    <article aria-label={name}>
      <div className="repo">
        <div className="repo-main">
          <div className="repo-head">
            <FolderGit2 size={21} />
            {enabled && latest ? (
              <button
                className="repo-name"
                title={folder}
                aria-expanded={expanded}
                aria-label={'最近提交 ' + name}
                onClick={() => expand(!expanded)}
              >
                <strong>{name}</strong>
                <ChevronDown size={15} />
              </button>
            ) : (
              <strong title={folder}>{name}</strong>
            )}
            {enabled && s && (
              <span title={s.branch}>
                <GitBranch size={14} />
                {s.branch}
              </span>
            )}
          </div>
          {enabled && s ? (
            <div className="repo-sub">
              <GitCommitHorizontal size={16} />
              {s.oid && <code>{s.oid.slice(0, 7)}</code>}
              <span title={latest?.subject}>
                {s.oid ? latest?.subject || '无提交说明' : '等待第一次提交'}
              </span>
            </div>
          ) : (
            <div className="repo-sub">
              <span>{enabled ? result.error || '正在读取…' : '已暂停监控'}</span>
            </div>
          )}
        </div>
        {enabled && s && (
          <div className="repo-status">
            <strong className={s.conflicts ? 'conflict' : s.changed ? 'dirty' : 'clean'}>
              {s.conflicts
                ? s.conflicts + ' 个文件冲突'
                : s.changed
                  ? s.changed + ' 个文件有改动'
                  : '工作区干净'}
            </strong>
            <span title={s.upstream}>{upstream(s)}</span>
          </div>
        )}
        <div className="repo-actions">
          {confirm ? (
            <>
              <button className="remove" onClick={remove}>
                确认移除
              </button>
              <button onClick={() => ask(false)}>取消</button>
            </>
          ) : (
            <>
              <button
                aria-label={'在访达中显示 ' + name}
                title={folder}
                onClick={() => void api!.project('reveal', folder)}
              >
                <FolderOpen size={17} />
              </button>
              <button
                aria-label={'移除 ' + name}
                title="移出列表，保留本地文件"
                onClick={() => ask(true)}
              >
                <X size={17} />
              </button>
            </>
          )}
        </div>
      </div>
      {enabled && expanded && latest && (
        <div className="repo-log">
          <strong>最近提交</strong>
          {s.history.map((item) => (
            <div key={item.oid} className="repo-sub">
              <code>{item.oid.slice(0, 7)}</code>
              <span title={item.subject}>{item.subject || '无提交说明'}</span>
              <time>
                {new Date(item.time).toLocaleString('zh-CN', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            </div>
          ))}
        </div>
      )}
    </article>
  )
}

export function Developer() {
  const { developer = false, projects = [] } = useKuro()
  const [busy, setBusy] = useState(false)
  const [error, showError] = useState('')
  const [refresh, update] = useState(0)
  const [visible, show] = useState(!document.hidden)
  const reload = () => update((n) => n + 1)
  useEffect(() => {
    const changed = () => show(!document.hidden)
    document.addEventListener('visibilitychange', changed)
    return () => document.removeEventListener('visibilitychange', changed)
  }, [])
  useEffect(() => {
    if (!visible || !developer || !projects.length) return
    const timer = setInterval(reload, 15000)
    const stop = api!.onProjectChanged(reload)
    return () => {
      clearInterval(timer)
      stop()
    }
  }, [visible, developer, projects.length])
  async function change(op: 'enable' | 'add' | 'remove', value?: boolean | string) {
    setBusy(true)
    showError('')
    try {
      const result = await api!.project(op, value)
      if (result.error) showError(result.error)
    } catch {
      showError('操作失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="card developer">
      <div className="row">
        <h2>
          <CodeXml />
          开发者模式
        </h2>
        <button
          role="switch"
          aria-label="开发者模式"
          className="switch"
          aria-checked={developer}
          disabled={busy}
          onClick={() => change('enable', !developer)}
        >
          <i />
        </button>
      </div>
      <div className="dev-description">
        {developer
          ? '大壮会在你提交代码时转圈庆祝。安静陪伴期间只更新项目状态。'
          : '开启后可添加本机 Git 项目，查看分支、文件改动和最近一次提交。'}
      </div>
      {developer && <CodexLink panelVisible={visible} />}
      <div className="row dev-list">
        <strong>
          我的项目 <span className="count">{projects.length}</span>
        </strong>
        {developer && (
          <div className="repo-actions">
            {!!projects.length && (
              <button aria-label="刷新项目" title="立即读取本地 Git 状态" onClick={reload}>
                <RefreshCw size={16} />
              </button>
            )}
            <button className="add" disabled={busy} onClick={() => change('add')}>
              <Plus size={17} />
              添加项目
            </button>
          </div>
        )}
      </div>
      {error && (
        <div role="alert" className="dev-error">
          {error}
        </div>
      )}
      {!projects.length && (
        <div className="empty">
          <div className="dev-portrait">
            <img src={portrait} alt="" />
            <CodeXml />
          </div>
          <strong>{developer ? '从第一个项目开始' : '让大壮陪你写代码'}</strong>
          <span>
            {developer
              ? '点击「添加项目」，选择受信任的 Git 仓库根目录。'
              : '打开右上角的开关，再选择想让大壮关注的项目。'}
          </span>
        </div>
      )}
      {projects.map((folder) => (
        <Project
          key={folder}
          folder={folder}
          enabled={developer && visible}
          refresh={refresh}
          remove={() => change('remove', folder)}
        />
      ))}
      <div className="dev-foot">
        只检查你添加的本地仓库。
        {developer
          ? '此页每 15 秒刷新，上游进度以本地记录为准。'
          : '关闭后停止监控，保留项目列表。'}
      </div>
    </section>
  )
}
