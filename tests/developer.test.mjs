import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdirSync,
  writeFileSync,
  renameSync,
  symlinkSync,
  realpathSync,
  utimesSync,
} from 'node:fs'
import { join } from 'node:path'
import { projectRoot, projectMonitor, inspectProject, parseStatus } from '../desktop/developer.mjs'
import { initial, snapshot, update } from '../desktop/state.mjs'

import { fixture } from './git-fixture.mjs'

test('旧存档默认不监控；关掉开关保留目录，移除只影响列表', () => {
  const old = initial()
  delete old.projects
  delete old.developer
  const add = { type: 'addProject', value: '/example' }
  assert.equal(update(old, add), old)
  const enabled = update(old, { type: 'developer', value: true })
  const one = update(enabled, add)
  assert.equal(update(one, add), one)
  const paused = snapshot(update(one, { type: 'developer', value: false }))
  assert.deepEqual(paused.projects, ['/example'])
  assert.deepEqual(update(paused, { type: 'removeProject', value: '/example' }).projects, [])
})

test('按 NUL 解析改名、冲突、换行文件名与双向分叉', () => {
  const data = [
    '# branch.oid 123',
    '# branch.head feat/ok',
    '# branch.upstream origin/feat/ok',
    '# branch.ab +2 -3',
    '2 R. ... new',
    '? old',
    'u UU ... conflict',
    '? a\n? b',
    '',
  ].join('\0')
  assert.deepEqual(parseStatus(data), {
    branch: 'feat/ok',
    upstream: 'origin/feat/ok',
    oid: '123',
    ahead: 2,
    behind: 3,
    changed: 3,
    conflicts: 1,
  })
})

test('真实仓库识别空分支、子目录、同目录别名、未跟踪文件和分离 HEAD', async () => {
  const { dir, repo, git } = fixture()
  const sub = join(repo, 'sub')
  mkdirSync(sub)
  await assert.rejects(projectRoot(sub))
  symlinkSync(repo, join(dir, 'alias'))
  assert.equal(await projectRoot(join(dir, 'alias')), realpathSync(repo))
  assert.equal((await inspectProject(repo)).oid, '')
  writeFileSync(join(sub, 'one\nfile'), 'one')
  writeFileSync(join(sub, 'two'), 'two')
  assert.equal((await inspectProject(repo)).changed, 2)
  git('add', '.')
  git('commit', '-qm', '第一版')
  git('checkout', '-q', '--detach')
  const clean = await inspectProject(repo)
  assert.equal(clean.branch, '分离 HEAD')
  assert.equal(clean.history[0].subject, '第一版')
  assert.equal(clean.changed, 0)
  assert.equal(clean.ahead, null)
})

test('首次添加不庆祝，首次提交和修订各庆祝一次，切分支、暂停、重启不补播', async () => {
  const { repo, git } = fixture()
  const events = []
  const monitor = projectMonitor((commit) => events.push(commit))
  await monitor.sync([repo])
  git('commit', '-q', '--allow-empty', '-m', '初次提交')
  await monitor.poll()
  await monitor.poll()
  assert.deepEqual(events, [true])
  git('checkout', '-qb', 'feature')
  await monitor.poll()
  assert.deepEqual(events, [true, false])
  git('commit', '--allow-empty', '--amend', '-qm', '修订')
  await monitor.poll()
  assert.deepEqual(events, [true, false, true])
  await monitor.sync([])
  git('commit', '-q', '--allow-empty', '-m', '监控已关闭')
  await monitor.sync([repo])
  await monitor.poll()
  assert.deepEqual(events, [true, false, true])
})

test('日志时间变化和项目重新挂载不能让同一提交重复庆祝', async () => {
  const { dir, repo, git } = fixture()
  git('commit', '-q', '--allow-empty', '-m', '旧提交')
  const events = []
  const monitor = projectMonitor((commit) => events.push(commit))
  await monitor.sync([repo])
  utimesSync(join(repo, '.git/logs/HEAD'), new Date(), new Date(Date.now() + 20000))
  await monitor.poll()
  const moved = join(dir, 'gone')
  renameSync(repo, moved)
  await monitor.poll()
  renameSync(moved, repo)
  await monitor.poll()
  assert.ok(!events.includes(true))
})
