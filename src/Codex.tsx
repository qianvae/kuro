/** 本地通道检测、模拟提醒、收到真实 Stop 三种状态要分开，尤其不能把自测显示成已完成信任。 */
import { useEffect, useState } from 'react'
import { Terminal, BellRing } from 'lucide-react'
import { api, useKuro, type CodexResult, type State } from './store'
import './codex.css'

export function CodexLink() {
  const { lastStop, quiet, sound, visible } = useKuro()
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
  const online = status === 'ready'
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
          ? '安装用户级 Stop Hook，在本机 Codex 每轮回复结束时提醒。只传工作目录简称和去重摘要。'
          : status === 'error'
            ? '请检查 hooks.json、系统 Python 3 和本地目录权限。'
            : status === 'repair'
              ? '脚本缺失或内容已改变，请修复后再检测。'
              : online && lastStop
                ? '上次收到回复提醒 · ' + new Date(lastStop).toLocaleString('zh-CN')
                : '首次使用请在 Codex 设置的 Hooks 中审阅大壮的 Stop 脚本，再发一条消息验证。'}
      </p>
      <div className="codex-tools">
        {(status === 'off' || status === 'repair') && (
          <button disabled={busy} onClick={() => run('install')}>
            {status === 'repair' ? '修复脚本' : '启用联动'}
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
        <span>{tip.test ? 'Codex 测试提醒' : 'Codex 有新回复啦'}</span>
      </strong>
      <p>
        {error
          ? '打开失败，请手动切回 Codex'
          : tip.test
            ? '大壮收到测试消息了！'
            : tip.project || '回去看看这次的回复吧'}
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
