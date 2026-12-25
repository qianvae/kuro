/**
 * 打包入口。npm run package:mac 先构建前端到 dist，再执行这里的图标生成、Electron 打包和本地签名。
 * 只在打包时调用这些系统命令，桌宠运行时不会执行。
 */
import { buildCalendar, calendarTool } from './build-calendar.mjs'
import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const iconset = resolve('release/Kuro.iconset')
mkdirSync(iconset, { recursive: true })
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const px = String(size * scale)
    execFileSync('sips', [
      '-z',
      px,
      px,
      'art/kuro.png',
      '--out',
      iconset + '/icon_' + size + 'x' + size + (scale === 2 ? '@2x' : '') + '.png',
    ])
  }
}
execFileSync('iconutil', ['-c', 'icns', iconset])
// 只把前端产物、桌面端代码和包描述装进应用。前端依赖已经由 Vite 打入 dist，测试数据与源码预览图留在仓库。
buildCalendar()
const calendarMessage = '在晨间简报展示日程，提前 10 分钟提醒。大壮只读取，不修改日历。'
const [folder] = await packager({
  extraResource: [calendarTool],
  extendInfo: {
    NSCalendarsFullAccessUsageDescription: calendarMessage,
    NSCalendarsUsageDescription: calendarMessage,
  },
  dir: '.',
  platform: 'darwin',
  arch: process.arch,
  name: 'Kuro',
  appBundleId: 'local.kuro.shiba',
  icon: resolve('release/Kuro.icns'),
  out: process.env.KURO_OUT || 'release',
  overwrite: true,
  prune: false,
  asar: true,
  electronVersion: require('electron/package.json').version,
  electronZipDir: process.env.ELECTRON_ZIP_DIR,
  // 打包器直接遍历磁盘，不能只依赖 .gitignore。只接受运行代码和构建资源，
  // 即便把 Codex 配置误放到 desktop 或 dist 子目录，也不会将它带入 app.asar。
  ignore: (p) => {
    if (
      !p ||
      ['/desktop', '/dist', '/dist/assets', '/dist/index.html', '/package.json'].includes(p)
    )
      return false
    if (/^\/desktop\/[a-z-]+\.(?:cjs|mjs|py)$/.test(p)) return false
    return !/^\/dist\/assets\/[\w-]+\.(?:js|css|png)$/.test(p)
  },
})
const bundle = resolve(folder, 'Kuro.app')
if (!existsSync(bundle)) throw new Error('Missing Kuro.app')
// 使用本机临时签名并校验应用包的完整性。公开分发还需另行安排开发者签名与公证。
execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' })
execFileSync('codesign', ['--verify', '--deep', '--strict', bundle])
console.log(bundle)
