import { chromium } from 'playwright-core'
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
const p = await browser.newPage({ viewport: { width: 920, height: 680 } })
p.on('pageerror', console.error)
p.on('console', (msg) => {
  if (msg.type() === 'error') console.log(msg.text())
})
await p.goto('http://127.0.0.1:5173/')
await p.waitForTimeout(1600)
await p.screenshot({ path: '/private/tmp/kuro-preview.png' })
await browser.close()
