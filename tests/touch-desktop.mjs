// 用独立数据目录点击真实的 WebGL 画布，验证小窝和最小尺寸的桌宠。坐标是坐姿下各部位占画布的比例。
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { initial } from '../desktop/state.mjs'

const profile = mkdtempSync(join(tmpdir(), 'kuro-touch-'))
writeFileSync(
  join(profile, 'companion.json'),
  JSON.stringify({ ...initial(), size: 124, morning: false }),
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
  await dogs[0].screenshot({ path: join(profile, 'start.png') })
  console.log(profile)
  assert.equal((await dogs[0].boundingBox()).width, 124)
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
  console.log('Touch smoke passed', profile)
} finally {
  await app.close()
}
