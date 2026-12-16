import { _electron as electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { deliver } from '../desktop/inbox.mjs'
import { dayKey } from '../desktop/briefing.mjs'
import { initial } from '../desktop/state.mjs'

const profile = mkdtempSync(join(tmpdir(), 'kuro-morning-'))
const inbox = join(profile, 'inbox')
const day = dayKey(new Date())
const task = (id, title, when) => ({
  id,
  title,
  due: when ? +new Date(day + 'T' + when) : 0,
  done: false,
  fired: true,
})
writeFileSync(
  join(profile, 'companion.json'),
  JSON.stringify({
    ...initial(),
    morning: false,
    tasks: [
      task('1', '确认面试时间', '09:30'),
      task('2', '整理本周项目进度', '14:00'),
      task('3', '给大壮买零食'),
    ],
  }),
)
const item = { title: '测试条目', detail: '仅用于桌面测试', url: 'https://example.org' }
deliver(inbox, {
  kind: 'jobs',
  date: day,
  summary: '本周新增两个岗位，分别是前端开发工程师和移动端开发工程师。',
  items: [item, item],
})
deliver(inbox, {
  kind: 'news',
  date: day,
  summary: '今天关注 React 的渲染优化，看看怎样让桌面宠物更省电。',
  items: [{ ...item, section: '前端', event_key: 'a' }],
})
const app = await electron.launch({
  executablePath: process.argv[2],
  args: [...(process.argv[2] ? [] : ['.']), '--user-data-dir=' + profile],
  timeout: 18000,
})
try {
  const panel = await app.firstWindow()
  await panel.waitForTimeout(1800)
  const home = app.windows().find((w) => !w.url().includes('#pet'))
  const pet = app.windows().find((w) => w.url().includes('#pet'))
  for (const w of [home, pet]) w.setDefaultTimeout(6000)
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  await button(home, '设置').click()
  const toggle = home.getByRole('switch', { name: '晨间简报' })
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await home.getByLabel('简报时间').fill('08:30')
  await pet.waitForFunction(() => window.kuro.read().morningTime === '08:30')
  // Only the temporary main process simulates a late morning login.
  await app.evaluate(() => {
    const date = new Date()
    date.setHours(9, 0, 0, 0)
    Date.now = () => date.getTime()
  })
  await toggle.click()
  await button(pet, '查看简报').waitFor()
  assert.match(await pet.locator('.morning-tip p').innerText(), /^北京/)
  await pet.screenshot({ path: '/private/tmp/kuro-morning-tip.png', omitBackground: true })
  await button(pet, '查看简报').click()
  await home.locator('.briefing').waitFor()
  await pet.locator('.morning-tip').waitFor({ state: 'hidden' })
  assert.equal(await home.locator('.brief-tasks .item').count(), 3)
  assert.equal(await home.locator('.brief-reading i').count(), 2)
  await home.locator('.forecast').filter({ hasNotText: '正在获取' }).waitFor({ timeout: 12000 })
  assert.match(await home.locator('.forecast strong').innerText(), /北京/)
  assert.equal(await home.locator('.brief-block.jobs h3').innerText(), '天津招聘')
  console.log('Weather:', await home.locator('.forecast').innerText())
  await home.screenshot({ path: '/private/tmp/kuro-morning.png' })
  await button(home, '完成确认面试时间').click()
  await home.waitForFunction(() => window.kuro.read().tasks[0].done)
  await home.locator('.brief-block.news .brief-report').click()
  await home.locator('.letter').waitFor()
  assert.deepEqual(await home.evaluate(() => window.kuro.read().readMail), ['news-' + day])
  await button(home, '小窝').click()
  await home.screenshot({ path: '/private/tmp/kuro-morning-home.png' })
  await button(home, '晨间简报').click()
  await home.locator('.briefing').waitFor()
  assert.equal(await home.locator('.brief-tasks .item').count(), 2)
  await button(home, '回到小窝').click()
  await button(home, '设置').click()
  assert.equal(await home.getByLabel('简报时间').inputValue(), '08:30')
  assert.equal(await pet.locator('.morning-tip').count(), 0)
  console.log('Morning desktop passed')
} finally {
  await app.close()
}
