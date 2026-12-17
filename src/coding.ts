/** 程序员道具。这里只认识姿势，不访问 Codex 或任务信息，两个窗口能各自复用同一套模型。 */
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { group, oval, shape } from './mesh'

function box(
  parent: T.Object3D,
  color: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  r: number,
) {
  return shape(parent, new RoundedBoxGeometry(w, h, d, 3, r), color, x, y, z, 0.28)
}
function line(
  parent: T.Object3D,
  points: number[][],
  color: string,
  thickness: number,
  loop = false,
) {
  const path = new T.CatmullRomCurve3(
    points.map(([x, y, z]) => new T.Vector3(x, y, z)),
    loop,
  )
  return shape(parent, new T.TubeGeometry(path, 48, thickness, 10, loop), color, 0, 0, 0, 0.27)
}
function glasses(head: T.Group) {
  const frame = group(head, 0, 0.036, 0)
  const ink = '#191920'
  // 圆角镜框从内侧向两边后掠，给突出的鼻梁和眼球留出空间。
  for (const s of [-1, 1]) {
    const rim = group(frame, s * 0.397, 0, 0.922)
    rim.rotation.y = s * 0.37
    line(
      rim,
      [
        [-0.302, 0.12, 0],
        [-0.22, 0.209, 0],
        [0, 0.23, 0],
        [0.23, 0.205, 0],
        [0.305, 0.124, 0],
        [0.283, -0.11, 0],
        [0.18, -0.218, 0],
        [0, -0.248, 0],
        [-0.187, -0.218, 0],
        [-0.28, -0.12, 0],
      ],
      ink,
      0.038,
      true,
    )
    const lens = oval(rim, '#a8ddfe', 0, 0, -0.006, 0.29, 0.226, 0.019)
    lens.material.transparent = true
    lens.material.opacity = 0.095
    lens.material.depthWrite = false
    line(
      rim,
      [
        [-0.22, 0.08, 0.022],
        [-0.2, 0.127, 0.022],
        [-0.157, 0.147, 0.022],
      ],
      '#fff8df',
      0.012,
    )
    line(
      frame,
      [
        [s * 0.676, 0.103, 0.811],
        [s * 0.785, 0.109, 0.641],
        [s * 0.95, 0.127, 0.145],
      ],
      ink,
      0.032,
    )
    oval(rim, '#e7b352', s * 0.287, 0.114, 0.039, 0.024, 0.024, 0.014)
  }
  line(
    frame,
    [
      [-0.127, 0.064, 1.024],
      [0, 0.11, 1.058],
      [0.127, 0.064, 1.024],
    ],
    ink,
    0.035,
  )
  return frame
}
function notebook(dog: T.Group) {
  const base = group(dog, 0, 0.18, 1.02)
  const shell = '#78b6ad'
  box(base, '#30545b', 0, -0.04, 0, 1.64, 0.106, 0.93, 0.05)
  box(base, '#acdcd1', 0, 0.012, 0, 1.65, 0.088, 0.94, 0.042)
  box(base, '#344b56', 0, 0.054, 0.073, 1.47, 0.025, 0.553, 0.012)
  // 四十个按键共用几何体和材质。实例矩阵只在建模时写一次，避免长时间打字时逐键提交绘制。
  const keys = new T.InstancedMesh(
    new RoundedBoxGeometry(0.13, 0.051, 0.109, 1, 0.019),
    new T.MeshStandardMaterial({ roughness: 0.7 }),
    40,
  )
  for (let i = 0; i < 40; i++) {
    keys.setMatrixAt(
      i,
      new T.Matrix4().makeTranslation(
        ((i % 10) - 4.5) * 0.144,
        0.079,
        0.27 - Math.floor(i / 10) * 0.13,
      ),
    )
    keys.setColorAt(i, new T.Color(i === 19 ? '#ffbe40' : '#66838b'))
  }
  base.add(keys)
  box(base, shell, 0, 0.058, -0.33, 0.59, 0.012, 0.2, 0.005)
  // 屏幕的转轴放在远离小狗的一边。面向用户的是带肉垫标志的外壳。
  const lid = group(base, 0, 0.063, 0.419)
  box(lid, '#29444d', 0, 0.429, 0, 1.64, 0.882, 0.092, 0.044)
  box(lid, shell, 0, 0.435, 0.031, 1.622, 0.854, 0.091, 0.044)
  box(lid, '#21323e', 0, 0.44, -0.052, 1.53, 0.763, 0.012, 0.005)
  const logo = group(lid, 0, 0.429, 0.079)
  logo.rotation.z = -0.16
  const cream = '#fff4cc'
  oval(logo, cream, 0, -0.064, 0, 0.147, 0.103, 0.016)
  for (const s of [-1, 1]) {
    oval(logo, cream, s * 0.064, 0.101, 0, 0.051, 0.07, 0.014).rotation.z = -s * 0.27
    oval(logo, cream, s * 0.167, 0.033, 0, 0.044, 0.058, 0.014).rotation.z = -s * 0.55
  }
  const sticker = group(lid, -0.546, 0.625, 0.079)
  sticker.rotation.z = 0.13
  box(sticker, '#263e4d', 0, 0, 0, 0.31, 0.205, 0.016, 0.008)
  line(
    sticker,
    [
      [-0.09, 0.053, 0.012],
      [-0.035, 0, 0.012],
      [-0.09, -0.046, 0.012],
    ],
    cream,
    0.015,
  )
  box(sticker, '#ffbe40', 0.053, -0.043, 0.014, 0.092, 0.021, 0.015, 0.006)
  lid.scale.y = 0.89
  return { base, lid }
}
function question(dog: T.Group) {
  const handle = group(dog)
  box(handle, '#965325', 0, 0.273, 0, 0.079, 1, 0.075, 0.036)
  const sign = group(handle, 0, 0.781, 0)
  box(sign, '#a9531b', 0, 0, 0, 0.805, 0.848, 0.175, 0.085)
  box(sign, '#ffbf36', 0, 0, 0.048, 0.778, 0.819, 0.17, 0.084)
  box(sign, '#ffdf79', 0, 0, 0.112, 0.674, 0.713, 0.062, 0.03)
  line(
    sign,
    [
      [-0.14, 0.117, 0.149],
      [-0.097, 0.198, 0.149],
      [0.026, 0.224, 0.149],
      [0.139, 0.157, 0.149],
      [0.135, 0.063, 0.149],
      [0.01, -0.035, 0.149],
      [0, -0.084, 0.149],
    ],
    '#482636',
    0.054,
  )
  oval(sign, '#482636', 0, -0.215, 0.15, 0.06, 0.059, 0.044)
  return handle
}

export function codingKit(dog: T.Group, head: T.Group) {
  const frame = glasses(head)
  const { base, lid } = notebook(dog)
  const handle = question(dog)
  let typing = 0,
    waiting = 0
  // 以秒为单位平滑收放道具，打字按同一个节拍驱动低头和两只爪子的交替起落。
  function move(t: number, dt: number, work: boolean, ask: boolean) {
    const step = dt * 3.7
    typing = T.MathUtils.clamp(typing + (work ? step : -step), 0, 1)
    waiting = T.MathUtils.clamp(waiting + (ask ? step : -step), 0, 1)
    const type = T.MathUtils.smoothstep(typing, 0, 1)
    const hold = T.MathUtils.smoothstep(waiting, 0, 1)
    frame.visible = type + hold > 0.08
    frame.position.y = 0.036 + 0.16 * (1 - Math.min(1, type + hold))
    base.visible = type > 0.025
    base.scale.setScalar(type)
    lid.rotation.x = -Math.PI / 2 + type * 1.99
    handle.visible = hold > 0.02
    handle.scale.setScalar(hold)
    handle.rotation.z = -0.41 + Math.sin(t * 3.6) * 0.065
    const stroke = Math.sin(t * 16 + 0.6 * Math.sin(t * 3.8)) * (0.65 + 0.35 * Math.sin(t * 2.3))
    return { type, hold, stroke }
  }
  return { move, handle, base }
}
