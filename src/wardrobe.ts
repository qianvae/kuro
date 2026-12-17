/** 每日衣橱。款式表决定今天穿哪一件，版型和头饰负责把这套衣服穿到已有骨架上。 */
import * as T from 'three'
import { disposeMeshes, group, oval, shape } from './mesh'

const cream = '#fff4db'
const navy = '#244572'
const cherry = '#c32632'

// getDay() 从周日开始。复用固定对象，两个窗口独立取本地日期也会选中同款。
const week = [
  { name: '雏菊泡泡袖', hat: 'daisy', pattern: 'dots', base: '#ed8394', trim: cream },
  { name: '画家条纹衫', hat: 'beret', pattern: 'stripe', base: cream, trim: navy },
  { name: '小芽格子衫', hat: 'sprout', pattern: 'check', base: '#a9d98b', trim: '#31845c' },
  { name: '柠檬小雨衣', hat: 'rain', pattern: 'plain', base: '#ffbd24', trim: '#f07819' },
  { name: '雪花毛衣', hat: 'pom', pattern: 'snow', base: cherry, trim: cream },
  { name: '棒球外套', hat: 'cap', pattern: 'sport', base: '#2765ac', trim: cream },
  { name: '草莓格子衫', hat: 'bow', pattern: 'check', base: '#fff1d3', trim: '#df3b49' },
] as const
type Outfit = (typeof week)[number]

export function outfitFor(date: Date, enabled = true) {
  return enabled ? week[date.getDay()] : undefined
}

// 画一块可平铺的方形布料。重复次数按衣片周长和高度设置，让袖口与胸口的花纹大小接近。
function fabric({ base, trim, pattern }: Outfit) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = base
  ctx.fillRect(0, 0, 128, 128)
  ctx.fillStyle = trim
  switch (pattern) {
    case 'stripe':
      ctx.fillRect(0, 0, 128, 48)
      break
    case 'sport':
      ctx.fillRect(0, 0, 128, 13)
      ctx.fillRect(0, 24, 128, 13)
      break
    case 'check':
      ctx.globalAlpha = 0.55
      ctx.fillRect(0, 0, 64, 128)
      ctx.fillRect(0, 0, 128, 64)
      break
    case 'dots':
      for (const a of [32, 96]) {
        ctx.beginPath()
        ctx.arc(a, a, 16, 0, Math.PI * 2)
        ctx.fill()
      }
      break
    case 'snow':
      // 像素针脚拼出八角雪花，上下各留一道细边。
      ctx.fillRect(0, 0, 128, 7)
      ctx.fillRect(0, 121, 128, 7)
      const rows = ['1001001', '0101010', '0011100', '1111111', '0011100', '0101010', '1001001']
      rows.forEach((row, y) => {
        for (let x = 0; x < row.length; x++)
          if (row[x] === '1') ctx.fillRect(22 + x * 12, 22 + y * 12, 12, 12)
      })
      break
  }
  // 细密的经纬线在近处可见，缩到桌宠尺寸时由纹理的多级采样平滑掉。
  ctx.globalAlpha = 0.085
  ctx.fillStyle = '#4b261b'
  for (let i = 0; i < 128; i += 4) {
    ctx.fillRect(i, 0, 1, 128)
    ctx.fillRect(0, i, 128, 1)
  }
  return canvas
}

// 在局部坐标里用一列 [半径, 高度] 描出外轮廓，绕 Y 轴缝合。胸口往前挺，袖子往爪尖倾斜。
// 变换后的法线决定光落在布料上的明暗。衣摆向内收一圈，转身时也不会看到悬空的薄片。
function garment(parent: T.Group, outfit: Outfit, cloth: HTMLCanvasElement, sleeve: boolean) {
  function panel(profile: number[][], tint: string) {
    const geo = new T.LatheGeometry(
      profile.map(([r, y]) => new T.Vector2(r, y)),
      56,
    )
    const { position, uv } = geo.attributes
    const tinting = new T.BufferAttribute(new Float32Array(position.count * 3), 3)
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i)
      const center = sleeve ? 0.048 - 0.19 * y : 0.01 + 0.27 * y
      // 下巴和前腿之间的布料常处于背光处，轻压明度来表现层次，不必额外生成阴影贴图。
      const light = sleeve
        ? 0.9 - 0.45 * T.MathUtils.smoothstep(y, -0.2, 0.04)
        : 0.84 - 0.53 * T.MathUtils.smoothstep(y, 0.21, 0.51)
      tinting.setXYZ(i, light, light, light)
      position.setZ(i, position.getZ(i) + center)
      uv.setXY(i, uv.getX(i) * (sleeve ? 5 : 12), (y + (sleeve ? 0.19 : 0)) * 2.9 + 0.5)
    }
    geo.computeVertexNormals()
    geo.setAttribute('color', tinting)
    const part = shape(parent, geo, tint, 0, 0, 0)
    part.material.vertexColors = true
    return part
  }
  const shirt = panel(
    sleeve
      ? [
          [0.21, -0.38],
          [0.267, -0.33],
          [0.293, -0.26],
          [0.293, -0.12],
          [0.263, 0.01],
          [0.18, 0.12],
          [0, 0.16],
        ]
      : [
          [0.46, -0.38],
          [0.569, -0.33],
          [0.606, -0.23],
          [0.647, -0.06],
          [0.653, 0.14],
          [0.631, 0.29],
          [0.577, 0.42],
          [0.53, 0.49],
          [0.44, 0.53],
        ],
    '#ffffff',
  )
  const map = new T.CanvasTexture(cloth)
  map.colorSpace = T.SRGBColorSpace
  map.wrapS = map.wrapT = T.RepeatWrapping
  shirt.material.map = map
  panel(
    sleeve
      ? [
          [0.19, -0.435],
          [0.256, -0.43],
          [0.273, -0.405],
          [0.277, -0.345],
          [0.264, -0.32],
          [0.22, -0.32],
        ]
      : [
          [0.47, -0.387],
          [0.536, -0.387],
          [0.565, -0.37],
          [0.592, -0.314],
          [0.563, -0.3],
        ],
    outfit.trim,
  )
}

// 帽子占用两耳之间的空间，跟随头部倾斜。小装饰沿局部 Z 轴朝前，避免挡住表情和信件。
function accessory(head: T.Group, { hat, base, trim }: Outfit) {
  const top = group(head, -0.065, 0.733, 0.135)
  top.rotation.set(0.21, 0, 0.14)
  switch (hat) {
    case 'beret':
      oval(top, '#942330', 0, 0, 0, 0.347, 0.085, 0.32)
      oval(top, cherry, -0.05, 0.108, 0, 0.431, 0.152, 0.386)
      oval(top, '#a6232a', -0.066, 0.266, 0, 0.033, 0.057, 0.033)
      break
    case 'sprout':
      oval(top, trim, 0, 0.083, 0, 0.03, 0.153, 0.03)
      for (const s of [-1, 1])
        oval(
          top,
          s < 0 ? '#64ac42' : '#91cb42',
          s * 0.132,
          0.213,
          0,
          0.183,
          0.084,
          0.067,
        ).rotation.z = s * 0.5
      break
    case 'rain':
      oval(top, base, 0, 0.022, 0, 0.351, 0.267, 0.343, 0.26)
      oval(top, trim, 0, 0.087, 0, 0.362, 0.058, 0.352)
      oval(top, base, 0, 0.026, 0, 0.482, 0.062, 0.47, 0.24)
      break
    case 'pom':
      oval(top, base, 0, 0.06, 0, 0.372, 0.258, 0.344)
      oval(top, trim, 0, 0.024, 0, 0.41, 0.099, 0.379)
      oval(top, trim, 0, 0.35, 0, 0.112, 0.109, 0.112)
      for (const side of [-1, 1]) oval(top, trim, side * 0.095, 0.195, 0.277, 0.023, 0.023, 0.023)
      break
    case 'cap':
      top.rotation.y = -0.35
      oval(top, base, 0, 0.012, 0, 0.391, 0.264, 0.376)
      oval(top, navy, 0, 0.003, 0.302, 0.374, 0.044, 0.267)
      oval(top, trim, 0, 0.273, 0, 0.048, 0.026, 0.048)
      // 棒球帽正面的爪印刺绣。
      const patch = group(top, 0, 0.131, 0.343)
      patch.rotation.x = -0.48
      oval(patch, trim, 0, -0.018, 0, 0.049, 0.034, 0.012)
      for (const s of [-1, 1]) {
        oval(patch, trim, 0.024 * s, 0.038, 0, 0.017, 0.023, 0.012)
        oval(patch, trim, 0.068 * s, 0.016, 0, 0.015, 0.02, 0.012)
      }
      break
    case 'bow':
      top.position.set(0.322, 0.632, 0.47)
      top.rotation.z = -0.36
      for (const s of [-1, 1])
        oval(top, trim, 0.14 * s, 0, 0, 0.166, 0.119, 0.081).rotation.z = s * 0.18
      oval(top, '#af2339', 0, 0, 0.05, 0.082, 0.089, 0.078)
      break
    case 'daisy':
      top.position.set(-0.374, 0.613, 0.518)
      for (let i = 0; i < 7; i++) {
        const angle = (i * Math.PI * 2) / 7
        oval(
          top,
          trim,
          0.136 * Math.cos(angle),
          0.136 * Math.sin(angle),
          0,
          0.103,
          0.058,
          0.045,
        ).rotation.z = angle
      }
      oval(top, '#ffae22', 0, 0, 0.039, 0.09, 0.09, 0.062)
      break
  }
  return top
}

export function wardrobe(
  head: T.Group,
  chest: T.Group,
  paws: { arm: T.Group }[],
  collar: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>,
  chestFur: T.Mesh,
) {
  const original = collar.material.color.clone()
  const pieces: T.Group[] = []
  let current: Outfit | undefined | null = null
  return (next: Outfit | undefined) => {
    if (current === next) return false
    current = next
    // 只替换本次创建的节点。吊牌、未读红点和正在播放的动作始终留在原骨架上。
    for (const part of pieces) {
      part.removeFromParent()
      disposeMeshes(part)
    }
    pieces.length = 0
    // 胸口的长绒毛会穿透衣料，穿衣时只收起毛束，保留底下的身体网格。
    chestFur.visible = !next
    collar.material.color.copy(original)
    if (next) {
      collar.material.color.set(next.trim)
      const cloth = fabric(next)
      const body = group(chest)
      garment(body, next, cloth, false)
      if (next.hat === 'rain' || next.hat === 'cap') {
        // 前襟沿胸部斜面排列，给项圈吊牌留出空间。
        for (const [y, z] of [
          [0.15, 0.707],
          [-0.03, 0.653],
          [-0.21, 0.567],
        ]) {
          oval(body, next.trim, 0, y, z, 0.042, 0.042, 0.018)
          oval(body, cream, 0, y, z + 0.013, 0.027, 0.027, 0.012)
        }
      }
      pieces.push(body, accessory(head, next))
      for (const { arm } of paws) {
        const sleeve = group(arm)
        garment(sleeve, next, cloth, true)
        pieces.push(sleeve)
      }
    }
    return true
  }
}
