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
const [folder] = await packager({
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
  ignore: (p) => !!p && !/^\/(?:dist|desktop|package\.json)(?:\/|$)/.test(p),
})
const bundle = resolve(folder, 'Kuro.app')
if (!existsSync(bundle)) throw new Error('Missing Kuro.app')
execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' })
execFileSync('codesign', ['--verify', '--deep', '--strict', bundle])
console.log(bundle)
