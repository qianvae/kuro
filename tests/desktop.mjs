import { _electron as electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { initial } from '../desktop/state.mjs'
import { deliver } from '../desktop/inbox.mjs'
const profile = mkdtempSync(join(tmpdir(), 'kuro-'))
// The dedicated briefing test covers the morning delivery. Keep mail/audio checks time-independent.
writeFileSync(join(profile, 'companion.json'), JSON.stringify({ ...initial(), morning: false }))
const inbox = join(profile, 'inbox')
deliver(inbox, { kind: 'jobs', date: '2026-12-14', summary: '本周没有新岗位', items: [] })
const app = await electron.launch({
  executablePath: process.argv[2],
  args: [...(process.argv[2] ? [] : ['.']), '--user-data-dir=' + profile],
  timeout: 18000,
})
app.process().stderr.on('data', (buf) => console.log(buf.toString().slice(0, 500)))
try {
  const panel = await app.firstWindow()
  await panel.waitForTimeout(1600)
  const pages = app.windows()
  console.log(pages.map((w) => w.url()))
  const home = pages.find((w) => !w.url().includes('#pet'))
  const pet = pages.find((w) => w.url().includes('#pet'))
  assert.equal(await home.title(), '大壮的小窝')
  assert.equal(await pet.title(), '小黑柴大壮')
  assert.equal(await home.locator('.logo').innerText(), '大壮')
  await app.evaluate(({ BrowserWindow }) => {
    globalThis.cues = []
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.on('audio-state-changed', ({ audible }) => {
        if (audible)
          globalThis.cues.push(win.webContents.getURL().includes('#pet') ? 'pet' : 'panel')
      })
    }
  })
  const checkSounds = async (count) => {
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      if (
        await app.evaluate(
          ({ BrowserWindow }, target) =>
            globalThis.cues.length >= target &&
            BrowserWindow.getAllWindows().every((w) => !w.webContents.isCurrentlyAudible()),
          count,
        )
      )
        break
      await home.waitForTimeout(100)
    }
    await home.waitForTimeout(500)
    assert.deepEqual(await app.evaluate(() => globalThis.cues), Array(count).fill('panel'))
  }
  for (const w of pages) {
    w.setDefaultTimeout(4200)
    w.on('pageerror', console.error)
    assert.equal(await w.locator('canvas').count(), 1)
  }
  await home.screenshot({ path: '/private/tmp/kuro-home.png' })
  await pet.screenshot({ path: '/private/tmp/kuro-pet.png', omitBackground: true })
  const btn = (p, n) => p.getByRole('button', { name: n, exact: true }).first()
  const click = (n) => btn(home, n).click()
  await pet.locator('.puppy.jobs[data-unread]').waitFor()
  await pet.screenshot({ path: '/private/tmp/kuro-envelope.png', omitBackground: true })
  await btn(pet, '稍后看').click()
  await pet.locator('.puppy.idle[data-unread]').waitFor()
  assert.equal(await pet.locator('.mail-delivery').count(), 0)
  await home
    .locator('nav')
    .getByRole('button', { name: /收件箱/ })
    .click()
  await click('未读')
  await click('收藏报告')
  await click('收藏')
  await home.locator('.envelope.jobs').click()
  await home.getByText('本周没有新岗位').waitFor()
  await pet.locator('aside').waitFor({ state: 'hidden' })
  await click('返回收件箱')
  await click('全部')
  await home.locator('.envelope.jobs').waitFor()
  await (await app.browserWindow(home)).evaluate((w) => w.hide())
  deliver(inbox, {
    kind: 'news',
    date: '2026-12-16',
    summary: '今天有一条新资讯',
    items: [
      {
        title: '框架更新',
        section: '前端',
        detail: '12 月 16 日 · 示例内容',
        url: 'https://example.org/',
        event_key: 'test-release',
      },
    ],
  })
  await btn(pet, '查看报告').waitFor()
  await checkSounds(1)
  await (await app.browserWindow(home)).evaluate((w) => w.show())
  await pet.screenshot({ path: '/private/tmp/kuro-mail-tip.png', omitBackground: true })
  await home.locator('.envelope.news i').waitFor()
  await home.screenshot({ path: '/private/tmp/kuro-mail.png' })
  await btn(pet, '接收技术资讯日报').click()
  await pet.locator('.puppy[data-unread]').waitFor({ state: 'hidden' })
  await home.getByText('框架更新').waitFor()
  assert.equal(await home.getByText('本期暂无新资讯').count(), 2)
  assert.equal(await home.locator('.story button').getAttribute('title'), 'https://example.org/')
  await home.screenshot({ path: '/private/tmp/kuro-report.png' })
  await home.reload()
  await click('收件箱')
  await home.locator('.envelope.jobs').waitFor()
  assert.equal(await home.locator('.envelope i').count(), 0)
  await click('收藏')
  assert.equal(await home.locator('.envelope').count(), 1)
  await click('取消收藏')
  await home.getByText('点击星标，把想留着看的报告收藏在这里。').waitFor()
  await click('小窝')
  for (const kind of ['jobs', 'news']) {
    await (await app.browserWindow(pet)).evaluate((win, k) => win.webContents.send('play', k), kind)
    await pet.locator('.puppy.' + kind).waitFor()
    await pet.locator('.puppy').click()
    await pet.locator('.puppy.idle').waitFor()
  }
  assert.equal(await pet.evaluate(() => window.kuro.read().mail.length), 2)
  // Only reversals over the head count, without holding down the drag button.
  const dog = await pet.locator('.puppy').boundingBox()
  const pass = (fraction) =>
    pet.mouse.move(dog.x + dog.width * fraction, dog.y + dog.height * 0.31, { steps: 4 })
  await pass(0.39)
  await pass(0.61)
  await pass(0.39)
  await pet.locator('.pat').waitFor()
  for (let i = 0; i < 8; i++) {
    await pet.waitForTimeout(225)
    await pass(i % 2 ? 0.39 : 0.61)
  }
  await pet.locator('.belly').waitFor()
  await pet.waitForTimeout(1000)
  await pet.screenshot({ path: '/private/tmp/kuro-belly.png', omitBackground: true })
  await pet.locator('.puppy').click()
  await pet.locator('.pat').waitFor()
  const both = async (pose) =>
    Promise.all([pet, home].map((w) => w.locator('.puppy.' + pose).waitFor()))
  const carryDog = async (pose) => {
    await pet.mouse.move(dog.x + dog.width / 2, dog.y + dog.height * 0.67)
    await pet.mouse.down()
    await pet.mouse.move(dog.x + dog.width / 2 - 40, dog.y + dog.height * 0.55, { steps: 6 })
    await pet.locator('.puppy.drag').waitFor()
    await pet.waitForTimeout(450)
    await pet.mouse.up()
    await both(pose)
    await pet.waitForTimeout(560)
    assert.equal(await pet.locator('.puppy.pat').count(), 0)
  }
  await carryDog('idle')
  await click('睡觉')
  await both('sleep')
  await carryDog('sleep')
  assert.equal(await btn(home, '安静陪伴').getAttribute('aria-pressed'), 'false')
  await pet.waitForTimeout(2300)
  await pet.screenshot({ path: '/private/tmp/kuro-desktop-sleep.png', omitBackground: true })
  await pet.locator('.puppy').click({ position: { x: 86, y: 135 } })
  await both('idle')
  await click('玩球')
  await both('play')
  const first = await home.evaluate(() => window.kuro.read().activity.since)
  await carryDog('play')
  assert.equal(await home.evaluate(() => window.kuro.read().activity.since), first)
  await home.waitForTimeout(500)
  await pet.screenshot({ path: '/private/tmp/kuro-desktop-play.png', omitBackground: true })
  await btn(pet, '再抛一次').click()
  await home.waitForFunction((since) => window.kuro.read().activity.since > since, first)
  await click('收球')
  await both('idle')
  await click('抱抱我')
  await pet.locator('.hug').waitFor()
  await click('一起呼吸')
  await home.locator('.breathe').waitFor()
  await click('结束练习')
  await click('开心')
  await click('心情')
  await home.locator('.logs .item').waitFor()
  await click('任务')
  await click('添加任务')
  await home.locator('input').first().fill('测试任务')
  await click('保存任务')
  await home.getByRole('checkbox').click()
  await home.reload()
  assert.equal(await home.getByRole('checkbox').getAttribute('aria-checked'), 'true')
  await click('小窝')
  await click('添加任务')
  const phrase = home.getByLabel('任务内容')
  const due = home.getByLabel('提醒时间', { exact: true })
  await phrase.fill('明天下午三点提醒我开会')
  assert.match(await due.inputValue(), /T15:00$/)
  await home.locator('.suggestion').getByText('开会').waitFor()
  await home.getByRole('dialog').screenshot({ path: '/private/tmp/kuro-task-text.png' })
  await phrase.press('Enter')
  await click('查看任务')
  await home.getByRole('checkbox', { name: '开会', exact: true }).waitFor()
  await click('添加任务')
  await phrase.fill('明天25点开会')
  assert.equal(await btn(home, '保存任务').isDisabled(), true)
  await phrase.fill('今天凌晨零点开会')
  assert.equal(await btn(home, '保存任务').isDisabled(), true)
  await phrase.fill('半小时后提醒我取快递')
  await click('用原文')
  assert.equal(await due.inputValue(), '')
  await click('识别时间')
  await due.fill('2099-03-12T18:30')
  await phrase.fill('半小时后提醒我下楼取快递')
  assert.equal(await due.inputValue(), '2099-03-12T18:30')
  await click('恢复识别时间')
  const before = Date.now()
  await click('保存任务')
  await home.getByRole('checkbox', { name: '下楼取快递' }).waitFor()
  const at = await home.evaluate(
    () => window.kuro.read().tasks.find((t) => t.title === '下楼取快递').due,
  )
  assert.ok(at >= before + 1800000 && at <= Date.now() + 1800000)
  await click('提醒')
  await home.getByRole('switch').first().click()
  await click('设置')
  const sound = home.getByRole('switch', { name: '提示音' })
  const volume = home.getByRole('slider', { name: '提示音量' })
  assert.equal(await volume.inputValue(), '75')
  await volume.press('ArrowLeft')
  await pet.waitForFunction(() => window.kuro.read().volume === 70)
  assert.equal(await sound.getAttribute('aria-checked'), 'true')
  await home.screenshot({ path: '/private/tmp/kuro-sound.png' })
  await sound.click()
  await pet.waitForFunction(() => window.kuro.read().sound === false)
  await home.reload()
  await click('设置')
  assert.equal(await sound.getAttribute('aria-checked'), 'false')
  assert.equal(await volume.inputValue(), '70')
  await sound.click()
  await click('试听消息音')
  await checkSounds(2)
  await click('试听任务音')
  await checkSounds(3)
  await home.getByRole('slider', { name: '桌宠大小' }).focus()
  await home.keyboard.press('ArrowRight')
  await pet.waitForFunction(() => window.innerHeight === 332)
  await pet.locator('.puppy').dblclick()
  await home.locator('.hero').waitFor()
  await click('设置')
  await home.getByRole('switch', { name: '安静陪伴' }).click()
  await pet.locator('.sleep').waitFor()
  await home.getByRole('switch', { name: '显示桌宠' }).click()
  await home.waitForTimeout(150)
  assert.equal(await (await app.browserWindow(pet)).evaluate((w) => w.isVisible()), false)
  await home.getByRole('switch', { name: '显示桌宠' }).click()
  await home.evaluate(() =>
    window.kuro.action({
      type: 'add',
      id: 'due',
      value: { title: '闹钟测试', due: Date.now() + 1000 },
    }),
  )
  await pet.locator('aside').waitFor()
  await btn(pet, '10 分钟后').click()
  await home.locator('aside').waitFor({ state: 'hidden' })
  await checkSounds(3)
  await home.getByRole('switch', { name: '安静陪伴' }).click()
  await click('任务')
  await click('添加任务')
  await phrase.fill('1秒后提醒我有声任务')
  await click('保存任务')
  await pet.getByText('有声任务').waitFor()
  await pet.locator('.puppy.notice').waitFor()
  await pet.waitForTimeout(450)
  await pet.screenshot({ path: '/private/tmp/kuro-notice.png', omitBackground: true })
  await checkSounds(4)
  await btn(home, '重播任务提示音').click()
  await checkSounds(5)
  await btn(pet, '已完成').click()
  await pet.locator('.puppy.cheer').waitFor()
  // 模拟设备卡住。第一次 resume 永不完成，第二次启动音源但不派发 ended。
  // 只在临时小窝里替换音频接口，每次超时后都必须能够再次试听。
  await click('设置')
  await home.evaluate(() => {
    const NativeAudio = window.AudioContext
    window.stalled = []
    window.AudioContext = class extends NativeAudio {
      constructor() {
        super()
        window.stalled.push(this)
      }
      resume() {
        return window.stalled.length === 1 ? new Promise(() => {}) : Promise.resolve()
      }
      createBufferSource() {
        const source = super.createBufferSource()
        source.start = () => {
          this.started = true
        }
        return source
      }
    }
  })
  try {
    for (const i of [0, 1]) {
      await click('试听消息音')
      await home.waitForFunction((index) => window.stalled[index]?.state === 'closed', i, {
        timeout: 6000,
      })
    }
    assert.equal(await home.evaluate(() => window.stalled[1].started), true)
  } finally {
    await home.evaluate(() => {
      window.AudioContext = Object.getPrototypeOf(window.AudioContext)
      delete window.stalled
    })
  }
  console.log('Desktop smoke passed')
} finally {
  await app.close()
}
