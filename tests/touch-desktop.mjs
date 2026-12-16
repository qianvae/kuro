// 用独立数据目录点击真实的 WebGL 画布，验证小窝和最小尺寸的桌宠。坐标是坐姿下各部位占画布的比例。
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { initial } from '../desktop/state.mjs'
import { deliver } from '../desktop/inbox.mjs'

const profile = mkdtempSync(join(tmpdir(), 'kuro-touch-'))
writeFileSync(
  join(profile, 'companion.json'),
  JSON.stringify({ ...initial(), size: 124, morning: false, sound: false }),
)
const app = await electron.launch({
  executablePath: process.argv[2],
  args: [...(process.argv[2] ? [] : ['.']), '--user-data-dir=' + profile],
  timeout: 18000,
})
try {
  await app.firstWindow()
  if (app.windows().length < 2) await app.waitForEvent('window', { timeout: 5000 })
  await Promise.all(app.windows().map((w) => w.locator('canvas').waitFor()))
  const home = app.windows().find((w) => !w.url().includes('#pet'))
  const pet = app.windows().find((w) => w.url().includes('#pet'))
  const parts = [
    ['sneeze', 0.48, 0.435],
    ['ear-left', 0.32, 0.16],
    ['ear-right', 0.67, 0.14],
    ['paw-left', 0.4, 0.88],
    ['paw-right', 0.56, 0.88],
    ['wag', 0.79, 0.72],
    ['pat', 0.5, 0.27],
    ['belly', 0.49, 0.68],
  ]
  const dogs = [pet, home].map((w) => w.locator('.puppy'))
  // 在临时档案里开启安静陪伴再叫醒，暂停对真实系统光标的追踪。自动化点击只移动页面里的虚拟光标。
  await home.evaluate(() => {
    window.kuro.action({ type: 'quiet', value: true })
    window.kuro.action({ type: 'activity', value: 'idle' })
  })
  await Promise.all(
    [pet, home].map((w) =>
      w.waitForFunction(
        () => window.kuro.read().quiet && window.kuro.read().activity?.name === 'idle',
      ),
    ),
  )
  await home.waitForTimeout(1000)
  const [small, large] = await Promise.all(dogs.map((dog) => dog.boundingBox()))
  assert.equal(small.width, 124)
  // 同一按钮内拖过其他部位再回到起点，浏览器仍会派发 click。不能因此误翻身。
  const chest = [large.x + large.width * 0.49, large.y + large.height * 0.68]
  await home.mouse.move(...chest)
  await home.mouse.down()
  await home.mouse.move(chest[0], chest[1] - 60, { steps: 3 })
  await home.mouse.move(...chest, { steps: 3 })
  await home.mouse.up()
  assert.equal(await dogs[1].getAttribute('class'), 'puppy idle')

  // 监测主进程收到的真实穿透请求。先进入狗身，再移到旧矩形覆盖的透明角落。
  await app.evaluate(({ ipcMain }) => {
    globalThis.petHits = []
    globalThis.inboxRequests = 0
    ipcMain.on('page', (_, page) => {
      if (page === 'inbox') globalThis.inboxRequests++
    })
    ipcMain.on('hit', (_, on) => globalThis.petHits.push(on))
  })
  await pet.mouse.move(small.x + 2, small.y + 2)
  await pet.mouse.move(small.x + 62, small.y + 50)
  await pet.mouse.click(small.x + 32, small.y + 76)
  await pet.evaluate(() => window.kuro.read())
  assert.deepEqual(await app.evaluate(() => globalThis.petHits.slice(-2)), [true, false])
  assert.equal(await dogs[0].getAttribute('class'), 'puppy idle')
  console.log('Drag and click-through passed')
  for (const [pose, x, y] of parts) {
    for (const dog of dogs) {
      const { width, height } = await dog.boundingBox()
      await dog.click({ position: { x: Math.round(width * x), y: Math.round(height * y) } })
      assert.equal(await dog.getAttribute('class'), 'puppy ' + pose, pose + ' at ' + width)
    }
    console.log('Touch', pose)
    await home.waitForTimeout(pose === 'sneeze' ? 600 : 750)
    await dogs[1].screenshot({ path: join(profile, pose + '.png') })
    await Promise.all([pet, home].map((w) => w.locator('.puppy.idle').waitFor({ timeout: 4500 })))
    await home.waitForTimeout(200)
  }
  // 先按下再投递。等到叼信后才松手，原来的点击不能自动打开这封新信。
  await home.evaluate(() => window.kuro.action({ type: 'quiet', value: false }))
  await pet.waitForFunction(() => !window.kuro.read().quiet)
  await pet.mouse.move(small.x + 62, small.y + 50)
  await pet.mouse.down()
  deliver(join(profile, 'inbox'), {
    kind: 'jobs',
    date: '2026-12-14',
    summary: '测试投递',
    items: [],
  })
  await pet.locator('.puppy.jobs').waitFor({ timeout: 5000 })
  await pet.mouse.up()
  // 在主进程里检查跳转请求，避免用固定延时猜测另一个窗口何时完成已读处理。
  await pet.evaluate(() => window.kuro.read())
  assert.equal(await app.evaluate(() => globalThis.inboxRequests), 0)
  await dogs[0].click()
  await home.locator('.letter').waitFor({ timeout: 4000 })
  assert.equal(await app.evaluate(() => globalThis.inboxRequests), 1)
  await pet.waitForFunction(() => window.kuro.read().readMail?.includes('jobs-2026-12-14'))
  console.log('Touch smoke passed', profile)
} finally {
  await app.close()
}
