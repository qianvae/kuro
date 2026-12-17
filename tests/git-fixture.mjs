import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
// 仅在一次性目录里提交，隔离用户的 Git 配置和签名规则。
export function fixture(name = 'Shiba Studio') {
  const dir = mkdtempSync(join(tmpdir(), 'kuro-git-'))
  const repo = join(dir, name)
  mkdirSync(repo)
  const git = (...args) =>
    execFileSync(
      '/usr/bin/git',
      [
        '-c',
        'user.name=Demo',
        '-c',
        'user.email=test@example.org',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd: repo, env: { PATH: '/usr/bin:/bin', HOME: dir, GIT_CONFIG_NOSYSTEM: '1' } },
    )
  git('init', '-q', '-b', 'main')
  return { dir, repo, git }
}
