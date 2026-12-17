/**
 * 让点击跟随骨架。每帧只投影十几个关节附近的点，鼠标移动时只做椭圆测试，
 * 避免对密集的毛发网格逐个三角形求交。小窝和透明窗口各有一套投影。
 */
import { Vector3, type Camera, type Object3D } from 'three'

// 同一个表给 React 提供播放时长（毫秒）和小窝里的回应。左右均以大壮正面朝向我们时的画面为准。
export const reactions = {
  pat: [2300, '嘿嘿，再来回摸几下试试～'],
  belly: [3600, '肚皮也给你摸摸～'],
  'ear-left': [1550, '左边有动静？我听听！'],
  'ear-right': [1550, '右边有动静？我听听！'],
  sneeze: [1550, '啊啾！鼻尖有点痒。'],
  'paw-left': [1950, '握个爪！换另一边试试？'],
  'paw-right': [1950, '换这只爪也可以！'],
  wag: [2100, '咦，谁碰了我的尾巴？'],
} as const
export type Reaction = keyof typeof reactions

// 两个窗口共用同一条点击边界。使用屏幕坐标，因为拖动桌宠时画布本身也在移动。
type Point = { screenX: number; screenY: number }
export function movedBeyondTap(start: Point, current: Point) {
  return Math.hypot(current.screenX - start.screenX, current.screenY - start.screenY) > 3
}

type Rig = {
  head: Object3D
  ears: Object3D[]
  nose: Object3D
  chest: Object3D
  paws: { foot: Object3D; back: Object3D; arm: Object3D; hip: Object3D }[]
  kit: { base: Object3D; handle: Object3D }
  tail: Object3D
}

export function touchMap({ head, ears, nose, chest, paws, tail, kit }: Rig) {
  // 半径用画布宽高的比例表示，最小尺寸的桌宠也能点中鼻尖。重叠时先选小部件，再选脸和躯干。
  function zone(reaction: Reaction, node: Object3D, rx: number, ry: number, x = 0, y = 0, z = 0) {
    const local = new Vector3(x, y, z)
    const center = new Vector3()
    return { reaction, node, rx, ry, local, center }
  }
  // 帽顶高于原来的摸头区域。仅在戴帽时启用，避免脱帽后透明窗口截住桌面点击。
  const hat = zone('pat', head, 0.093, 0.058, -0.065, 0.86, 0.155)
  const zones = [
    zone('sneeze', nose, 0.074, 0.059),
    zone('ear-left', ears[0], 0.078, 0.099, 0, 0.236),
    zone('ear-right', ears[1], 0.078, 0.099, 0, 0.236),
    hat,
    // 道具也可起手拖动。沿用握爪交互，收起后立即恢复点击穿透。
    zone('paw-right', kit.handle, 0.107, 0.11, 0, 0.781, 0.12),
    zone('paw-left', kit.base, 0.148, 0.092, 0, 0.418, 0.61),
    zone('pat', head, 0.273, 0.217),
    ...paws.flatMap(({ foot, back, arm }, i) => {
      const paw = i === 0 ? 'paw-left' : 'paw-right'
      return [
        zone(paw, foot, 0.069, 0.068),
        zone(paw, back, 0.057, 0.059),
        zone(paw, arm, 0.055, 0.092, 0, -0.64, 0.16),
      ]
    }),
    zone('wag', tail, 0.102, 0.152, 0.66, 0.414, 0.05),
    zone('belly', chest, 0.189, 0.179, 0, 0.02, 0.38),
    // 后腿外侧超出胸部轮廓。让两块小区域随髋关节移动，不用固定矩形挡住桌面。
    ...paws.map(({ hip }) => zone('belly', hip, 0.083, 0.11)),
  ]
  let ready = false
  return {
    project(camera: Camera, wearingHat: boolean) {
      // renderer.render 已更新父子节点的世界矩阵。先从关节局部坐标变到世界，再投影到相机。
      // 指针的 x 以画布中心为零，y 从画布顶部向下增加，和相机的 Y 轴方向相反。
      for (const part of zones) {
        const { center, local, node } = part
        if (
          (part === hat && !wearingHat) ||
          !node.visible ||
          ((node === kit.handle || node === kit.base) && node.scale.x < 0.8)
        ) {
          center.set(Infinity, Infinity, 0)
          continue
        }
        center.copy(local).applyMatrix4(node.matrixWorld).project(camera)
        center.x /= 2
        center.y = (1 - center.y) / 2
      }
      ready = true
    },
    hit(x: number, y: number) {
      // 隐藏窗口可能在第一帧之前就接到鼠标事件，此时所有中心仍是零向量。
      if (!ready) return
      return zones.find(
        ({ center, rx, ry }) => ((x - center.x) / rx) ** 2 + ((y - center.y) / ry) ** 2 <= 1,
      )?.reaction
    },
  }
}
