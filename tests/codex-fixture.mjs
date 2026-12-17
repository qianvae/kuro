// 仅在临时 CODEX_HOME 创建最小表。故意不创建消息表，避免日后意外依赖对话内容。
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export function desktopFixture(home, now = Math.floor(Date.now() / 1000)) {
  mkdirSync(home, { recursive: true })
  const state = new DatabaseSync(join(home, 'state_5.sqlite'))
  const turns = new DatabaseSync(join(home, 'thread_history_1.sqlite'))
  state.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE threads(id TEXT PRIMARY KEY,cwd TEXT,archived INTEGER,originator TEXT,source TEXT,thread_source TEXT,updated_at INTEGER)`)
  turns.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,status TEXT,started_at INTEGER,completed_at INTEGER,first_user_item_id TEXT,PRIMARY KEY(thread_id,turn_id))`)
  function thread(id, project = 'Desk', source = 'user', archived = 0, origin = 'Codex Desktop') {
    state
      .prepare("INSERT OR REPLACE INTO threads VALUES(?,?,?,?,'vscode',?,?)")
      .run(id, '/private/' + project, archived, origin, source, now)
  }
  function turn(id, turn, status = 'inProgress', started = now, finished = now) {
    turns
      .prepare("INSERT OR REPLACE INTO thread_turns VALUES(?,?,?,?,?,'private-user')")
      .run(id, turn, status, started, status === 'inProgress' ? null : finished)
  }
  return {
    state,
    turns,
    thread,
    turn,
    close() {
      turns.close()
      state.close()
    },
  }
}
