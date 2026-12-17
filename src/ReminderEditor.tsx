/**
 * 新增和编辑共用一个表单。草稿只留在小窝，用户保存后才把内容和间隔交给主进程。
 * 删除需要再次确认，取消或按 Escape 都不会改变正在运行的计时器。
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BellPlus, Pencil, Trash2, X } from 'lucide-react'
import { reminderMaxMinutes, reminderTitleLimit, validInterval } from '../desktop/state.mjs'
import { send, type Reminder } from './store'

export function ReminderEditor({ reminder, close }: { reminder?: Reminder; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState(reminder?.title ?? '')
  // 保留输入字符串，允许用户先清空数字再输入。提交前才转为整数分钟。
  const [interval, setIntervalText] = useState(String(reminder?.minutes ?? 30))
  const [deleting, confirmDelete] = useState(false)
  const minutes = Number(interval)
  const valid = validInterval(minutes)
  const heading = reminder ? '编辑生活提醒' : '添加生活提醒'
  useEffect(() => {
    // 原生模态框负责限制键盘焦点，关闭后焦点回到打开它的按钮。
    const el = dialog.current!
    el.showModal()
    titleInput.current?.focus()
    return () => el.close()
  }, [])

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !valid || deleting) return
    send(reminder ? 'editReminder' : 'addReminder', reminder?.id ?? crypto.randomUUID(), {
      title: title.trim(),
      minutes,
    })
    close()
  }

  return (
    <dialog
      className="dialog reminder-dialog"
      ref={dialog}
      aria-labelledby="reminder-heading"
      onCancel={close}
    >
      <div className="row">
        <h2 id="reminder-heading">
          {deleting ? <Trash2 /> : reminder ? <Pencil /> : <BellPlus />}
          {deleting ? '删除生活提醒' : heading}
        </h2>
        <button onClick={close} aria-label="关闭">
          <X size={20} />
        </button>
      </div>
      {deleting && reminder ? (
        <>
          <p>确定删除「{reminder.title}」吗？删除后，大壮就不再提醒你这件事了。</p>
          <div className="row">
            <button className="light" onClick={() => confirmDelete(false)}>
              取消
            </button>
            <button
              className="dark"
              onClick={() => {
                send('deleteReminder', reminder.id)
                close()
              }}
            >
              确认删除
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit}>
          <div className="remind-at">
            <label htmlFor="reminder-title">提醒内容</label>
            <input
              id="reminder-title"
              required
              ref={titleInput}
              maxLength={reminderTitleLimit}
              value={title}
              placeholder="比如，放松一下肩颈"
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="remind-at">
            <label htmlFor="reminder-minutes">提醒间隔</label>
            <div className="reminder-interval">
              每
              <input
                id="reminder-minutes"
                type="number"
                required
                min={1}
                max={reminderMaxMinutes}
                step={1}
                value={interval}
                onChange={(e) => setIntervalText(e.target.value)}
              />
              分钟
              <div className="samples">
                {[15, 30, 60].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={minutes === n}
                    onClick={() => setIntervalText(String(n))}
                  >
                    {n} 分钟
                  </button>
                ))}
              </div>
            </div>
            <small className={valid ? '' : 'over'} aria-live="polite">
              {!valid
                ? '请输入 1 到 ' + reminderMaxMinutes + ' 之间的整数。'
                : !reminder
                  ? '保存后自动开启，从现在开始计时。'
                  : !reminder.next
                    ? '保存后仍保持关闭。'
                    : minutes === reminder.minutes
                      ? '改名不会影响下次提醒时间。'
                      : '修改间隔后重新计时。'}
            </small>
          </div>
          <div className="reminder-actions">
            {reminder && (
              <button className="remove-reminder" type="button" onClick={() => confirmDelete(true)}>
                <Trash2 size={16} />
                删除提醒
              </button>
            )}
            <button className="dark" type="submit" disabled={!title.trim() || !valid}>
              保存提醒
            </button>
          </div>
        </form>
      )}
    </dialog>
  )
}
