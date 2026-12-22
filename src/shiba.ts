/**
 * 大壮的模型和骨架动画。前半段是零件工厂，第一次读建议先跳到 makeShiba 查看父子关系，再按部位回看。
 * 局部坐标里 X 向右、Y 向上、Z 朝向正面，长度用场景单位，旋转用弧度。左右部件用 s = -1 或 1 镜像生成。
 * makeShiba 返回的 animate 函数每帧调整已有节点，表情、关节、道具和阴影共享这一帧的动作进度。
 */
import { group, oval, shape } from './mesh'
import { codingKit } from './coding'
import { wardrobe } from './wardrobe'
import { post } from './post'
import { makeBall } from './ball'
import * as T from 'three'
import { coat, point, smooth, gauss as g, color, black, ivory, ginger } from './coat'

import { touchMap, type Reaction } from './touch'
import { gazeMotion, steps, suspension, touchMotion, type idleClock } from './motion.mjs'

const sides = [-1, 1]
// 窗口选出的主要姿势。闲时的伸懒腰等小动作独立由 habit 描述，消息道具复用收件箱的 jobs 和 news 类型。
export type Pose =
  | 'jobs'
  | 'news'
  | 'idle'
  | Reaction
  | 'hug'
  | 'sleep'
  | 'drowsy'
  | 'drag'
  | 'breathe'
  | 'cheer'
  | 'commit'
  | 'typing'
  | 'question'
  | 'notice'
  | 'reply'
  | 'play'
function arc(parent: T.Object3D, color: string, points: number[][], size: number) {
  const path = new T.CatmullRomCurve3(points.map(([x, y, z]) => point(x, y, z)))
  return shape(parent, new T.TubeGeometry(path, 32, size, 10, false), color, 0, 0, 0)
}

// 先把头近似为椭球，再用 relief 给眼窝减深度、给口鼻加深度。front 复用正面的曲面公式，
// 嘴唇、胡须和叼信的支点都用它确定 Z 坐标，调整脸型时能一起跟随。
const smile = (x: number) =>
  -0.329 - 0.051 * g(Math.abs(x) - 0.141, 0.124) + 0.036 * smooth(Math.abs(x), 0.19, 0.35)
const cheekWidth = (y: number) => 0.865 * (1 - 0.052 * y + 0.124 * g(y + 0.26, 0.32))
function relief(x: number, y: number) {
  const u = Math.abs(x)
  const bridge = 0.135 * g(x, 0.195) * g(y + 0.075, 0.265)
  const snout = 0.385 * g(x * x, 0.142) * g(y + 0.293, 0.226)
  const pads = 0.088 * g(u - 0.14, 0.116) * g(y + 0.31, 0.128)
  const socket = -0.097 * g(u - 0.357, 0.162) * g(y - 0.025, 0.116)
  const brow = 0.033 * g(u - 0.36, 0.23) * g(y - 0.167, 0.1)
  return snout + bridge + pads + socket + brow
}
function front(x: number, y: number) {
  const v = y / 0.747
  const u = x / cheekWidth(v)
  return 0.752 * Math.sqrt(Math.max(0, 1 - v * v - u * u)) + relief(x, y)
}
// 毛色由多个连续权重混合。取 X 的绝对值得到对称花纹，frontMask 限制眉毛和眼圈只画在脸的正面。
function facePaint(x: number, y: number, z: number) {
  const u = Math.abs(x)
  const frontMask = smooth(z, 0.03, 0.56)
  const edge = -0.252 + 0.251 * g(u - 0.75, 0.177) + 0.25 * g(u, 0.295) - y - 0.54 * (1 - frontMask)
  // 豆豆眉在鼻梁一侧更饱满，往外逐渐变细，弧度沿眼窝展开。
  const arch = y - 0.345 + 1.9 * (u - 0.305) ** 2
  const brow = g(u - 0.341, 0.131) * g(arch, 0.107 - 0.039 * smooth(u, 0.3, 0.5)) * frontMask
  const eye = g(u - 0.41, 0.195) * g(y - 0.03, 0.18) * frontMask
  const temple = g(u - 0.654, 0.24) * g(y + 0.12, 0.23)
  const f = color(black).lerp(color('#47372e'), 0.25 * temple + 0.063 * g(y, 0.56))
  f.lerp(color('#a8734c'), 0.146 * smooth(edge, -0.17, 0.04))
  f.lerp(color('#c48e5e'), smooth(brow, 0.05, 0.51))
  f.lerp(color('#ffe0aa'), smooth(brow, 0.21, 0.88))
  f.lerp(color('#edc494'), smooth(edge, -0.04, 0.057))
  f.lerp(color(ivory), smooth(edge, 0.006, 0.108))
  f.multiplyScalar(1 - 0.84 * eye)
  // 在耳根、下颌和鼻子下方预先压暗颜色，以较低成本表现局部遮挡。
  f.multiplyScalar(1 - 0.52 * g(u - 0.695, 0.28) * g(y - 0.699, 0.24))
  f.multiplyScalar(1 - 0.52 * g(u, 0.22) * g(y + 0.292, 0.155) * frontMask)
  f.multiplyScalar(1 - 0.75 * g(y + 0.499, 0.067) * g(u, 0.36) * frontMask)
  // 在围脖上留一层柔和的口鼻投影。
  f.multiplyScalar(1 - 0.18 * g(y + 0.595, 0.157) * g(u, 0.41) * frontMask)
  f.multiplyScalar(1 - 0.2 * smooth(-y, 0.72, 0.99))
  return f
}
// 用头部读懂 coat 的三个回调。surface 决定外形，pigment 决定颜色，comb 决定毛流和毛长。
// 嘴唇和眼周的毛要短，否则会穿过眼睛或盖住笑容。
function skull(head: T.Group) {
  coat(head, {
    detail: 152,
    density: 80600,
    surface: (x, y, z) => {
      const X = x * cheekWidth(y),
        Y = 0.747 * y
      return point(X, Y, z * 0.752 + smooth(z, 0.1, 0.57) * relief(X, Y))
    },
    pigment: facePaint,
    comb: (x, y, z) => {
      const u = Math.abs(x)
      const cheek = u * cheekWidth(y)
      const lipDistance = smile(cheek) - 0.747 * y
      const clip =
        smooth(lipDistance, -0.055, -0.012) *
        (1 -
          smooth(lipDistance, 0.033 + 0.122 * g(cheek, 0.185), 0.091 + 0.126 * g(cheek, 0.185))) *
        (1 - smooth(cheek, 0.369, 0.45))
      const ruff = g(y + 0.34, 0.38) * smooth(u, 0.34, 0.82)
      const length =
        (1 - 0.985 * clip) *
        (0.066 + 0.119 * ruff + 0.032 * g(y + 0.66, 0.15)) *
        (1 - 0.734 * g(y + 0.39, 0.21) * g(x, 0.41)) *
        (1 - 0.84 * g(u - 0.4, 0.19) * g(y - 0.024, 0.15))
      return point(
        (1.2 + 0.12 * ruff) * x,
        0.84 * Math.tanh((y - 0.08) * 4) - 0.14 - 0.29 * ruff,
        -0.42 + 0.18 * z,
      )
        .normalize()
        .multiplyScalar(length)
    },
  })
}
function addEar(head: T.Group, s: number) {
  const ear = group(head, s * 0.565, 0.581, -0.115)
  ear.rotation.y = -s * 0.21 + 0.045
  ear.scale.y = 1 + 0.023 * s
  coat(ear, {
    density: 12300,
    detail: 68,
    surface: (x, y, z) => {
      const taper = 1 - 0.52 * y
      const bowl = smooth(z, 0.42, 0.98)
      return point(x * 0.283 * taper, y * 0.528, z * 0.236 * taper - 0.209 * bowl + 0.055 * y * y)
    },
    pigment: (x, y, z) => {
      const inner = smooth(z, 0.47, 0.98)
      const earColor = color('#201a1b').lerp(color('#e7a58f'), 0.54 * inner)
      earColor.lerp(color('#ffe4c4'), 0.75 * g(z - 0.694, 0.146) * g(y - 0.12, 0.68))
      return earColor.multiplyScalar(0.29 + 0.68 * smooth(y, -0.2, 0.59))
    },
    comb: (x, y, z) =>
      point(-x * (0.04 + 0.066 * smooth(z, 0.48, 0.72)), 0.044 + 0.052 * g(y, 0.4), 0.025 * z),
  })
  return ear
}
function addEye(head: T.Group, s: number) {
  const root = group(head, s * 0.364, 0.036, front(0.364, 0.036) + 0.062)
  root.rotation.y = s * 0.36
  root.rotation.z = s * 0.08
  const eye = group(root)
  // 压低眼球两端形成杏仁轮廓，按顶点位置混合虹膜和眼睑颜色。眨眼时再缩小眼球并切换到闭眼线。
  const geo = new T.SphereGeometry(1, 52, 36)
  const pos = geo.attributes.position
  const colors = []
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i)
    const d = Math.hypot(x + s * 0.079, y * 0.887 - 0.072)
    const tint = color('#110c0d').lerp(
      color('#75442a'),
      smooth(d, 0.49, 0.71) * (1 - smooth(d, 0.68, 0.84)) * (1 - smooth(y, -0.6, 0.3)),
    )
    tint.lerp(color('#584740'), 0.4 * smooth(Math.abs(x), 0.74, 0.93))
    // 虹膜稍向鼻梁偏，外眼角多露一点暖白。上下眼睑和眼球侧面保留阴影，避免形成整圈白边。
    const sclera = smooth(d, 0.84, 0.93) * (1 - smooth(Math.abs(y), 0.24, 0.66))
    tint.lerp(color('#ede3d6'), sclera * smooth(z, 0.08, 0.48) * 0.82)
    tint.lerp(color('#0d090b'), smooth(Math.abs(y), 0.67, 0.94))
    tint.lerp(color('#9eabbf'), 0.11 * g(y - 0.432, 0.174) * g(x, 0.87))
    colors.push(...tint.toArray())
    pos.setXYZ(i, 0.174 * x, 0.145 * y * (1 - 0.39 * x * x), 0.099 * z)
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  eye.add(new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true })))
  // 上眼线跟随眼球一起眨动。两端朝眼窝收拢，留下外眼角原有的一线暖白。
  arc(
    eye,
    '#100d0e',
    [
      [-0.166, 0.031, 0.012],
      [-0.093, 0.108, 0.022],
      [0, 0.143, 0.024],
      [0.093, 0.108, 0.022],
      [0.166, 0.031, 0.012],
    ],
    0.009,
  )
  const light = oval(eye, '#fffcf3', -0.049, 0.048, 0.092, 0.029, 0.03, 0.011)
  light.material.emissive.set('#f7efff')
  oval(eye, '#fcead6', 0.056, -0.052, 0.089, 0.01, 0.01, 0.006)
  const lid = arc(
    root,
    '#0e0b0c',
    [
      [-0.128, -0.006, 0.044],
      [0, 0.018, 0.06],
      [0.128, 0.002, 0.044],
    ],
    0.014,
  )
  return { eye, lid }
}
function muzzle(head: T.Group) {
  // 同一组顶点分别计算微笑、闭嘴和张嘴三个位置。后面通过 morphTargetInfluences 混合，
  // 这样打哈欠时嘴角仍贴合脸部，叼信时也可以平滑收回舌头。

  const lip = new T.PlaneGeometry(1, 1, 60, 12)
  const positions = lip.attributes.position
  const resting = positions.clone()
  const open = positions.clone()
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i) * 0.75
    const t = 0.5 - positions.getY(i)
    // 越靠近嘴角，上下唇越接近，开合时共用同一对端点。
    const fraction = t * Math.sqrt(Math.max(0, 1 - (x / 0.375) ** 4))
    const y = smile(x) - (0.033 + 0.128 * g(x, 0.18)) * fraction
    positions.setXYZ(i, x, y, front(x, y) + 0.015)
    const gape = smile(x) - (0.035 + 0.235 * g(x, 0.18)) * fraction
    open.setXYZ(i, x, gape, front(x, gape) + 0.026 + 0.14 * fraction * g(x, 0.18))
    const shut = smile(x) - 0.018 * fraction
    resting.setXYZ(i, x, shut, front(x, shut) + 0.015)
  }
  lip.morphAttributes.position = [resting, open]
  lip.computeVertexNormals()
  const mouth = shape(head, lip, '#251416', 0, 0, 0)
  mouth.material.side = T.DoubleSide
  const tongue = oval(
    head,
    '#ffffff',
    0,
    -0.439,
    front(0, -0.401) + 0.021,
    0.112,
    0.119,
    0.038,
    0.22,
  )
  // 舌根藏在嘴唇后方，舌尖放宽。中线只刻在正面，打哈欠转动时不会在背面鼓起。
  const groove = tongue.geometry.attributes.position
  const pink = []
  for (let i = 0; i < groove.count; i++) {
    const x = groove.getX(i),
      y = groove.getY(i),
      z = groove.getZ(i)
    const crease = g(x, 0.012) * smooth(y, -0.102, -0.021) * smooth(z, 0, 0.026)
    groove.setXYZ(i, x * (1 - 1.62 * y), y, z - 0.009 * crease)
    const shade = color('#ff949a').lerp(color('#943b4a'), smooth(y, -0.073, 0.082))
    pink.push(...shade.multiplyScalar(1 - 0.39 * crease).toArray())
  }
  tongue.geometry.setAttribute('color', new T.Float32BufferAttribute(pink, 3))
  tongue.material.vertexColors = true
  tongue.geometry.computeVertexNormals()
  // 鼻孔和鼻中沟直接压进鼻头曲面。细小的起伏改变法线，高光随转头移动。
  const nose = shape(
    head,
    new T.SphereGeometry(1, 88, 58),
    '#ffffff',
    0,
    -0.192,
    front(0, -0.19) + 0.044,
    0.54,
  )
  const p = nose.geometry.attributes.position
  const leather = []
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i)
    const u = Math.abs(x)
    const facing = smooth(z, 0, 0.53)
    const nostril = g(u - 0.49, 0.215) * g(y + 0.052 + 0.38 * (u - 0.49), 0.21) * facing
    const seam = g(x, 0.052) * (1 - smooth(y, -0.68, 0.11)) * facing
    const grain = Math.sin(71 * x + 5 * Math.cos(18 * y)) * Math.sin(67 * y + 4 * Math.sin(19 * x))
    p.setXYZ(
      i,
      0.165 * x * (1 + 0.24 * y),
      0.109 * y - 0.01 * g(x, 0.31),
      0.098 * z - 0.042 * nostril - 0.005 * seam + 0.00075 * grain,
    )
    const shade = color('#211d1e').lerp(color('#050405'), smooth(nostril, 0.16, 0.55))
    leather.push(...shade.multiplyScalar(1 - 0.51 * seam + 0.09 * grain).toArray())
  }
  nose.geometry.setAttribute('color', new T.Float32BufferAttribute(leather, 3))
  nose.material.vertexColors = true
  nose.geometry.computeVertexNormals()
  for (const s of sides) {
    for (let i = 0; i < 3; i++) {
      const x = 0.194 + 0.05 * i,
        y = -0.26 - 0.035 * i
      const z = front(x, y)
      oval(head, '#a67f59', s * x, y, z + 0.006, 0.008, 0.008, 0.008)
      const hair = arc(
        head,
        '#fffcf6',
        [
          [s * x, y, z + 0.007],
          [s * (x + 0.111), y + 0.01, z + 0.028],
          [s * (x + 0.237), y - 0.026 - i * 0.019, z + 0.01],
        ],
        0.0023,
      )
      hair.material.transparent = true
      hair.material.opacity = 0.63
    }
  }
  const seam = arc(
    head,
    '#452721',
    [-0.26, -0.293, -0.332, -0.359].map((y) => [0, y, front(0, y) + 0.012]),
    0.009,
  )
  seam.scale.x = 0.82
  function moveJaw(retracted: number, t: number, yawn: number, hot: boolean) {
    mouth.morphTargetInfluences![1] = yawn * (1 - retracted)
    tongue.rotation.x = 0.28 + 0.68 * yawn
    mouth.morphTargetInfluences![0] = retracted
    // 热天闲坐时吐舌更明显，睡觉、叼信和打哈欠仍由原有的闭嘴权重与下颌控制。
    tongue.scale.y =
      (hot ? 1.14 + 0.12 * Math.sin(t * 11) : 0.91 + 0.054 * Math.sin(t * 7)) * (1 - retracted)
    tongue.visible = retracted < 0.96
    tongue.position.y = -0.457 + 0.069 * retracted - 0.14 * yawn
    tongue.position.z = front(0, -0.401) + 0.021 - 0.1 * retracted - 0.17 * yawn
  }
  return { moveJaw, nose }
}
// 用一条样条曲线定义卷尾中心线。沿曲线取点和切线，再展开横截面，让毛流沿尾巴方向生长。
function addTail(body: T.Group) {
  const tail = group(body, 0.34, -0.561, -0.401)
  const path = new T.CatmullRomCurve3([
    point(0, 0, 0),
    point(0.486, 0.085, 0.013),
    point(0.773, 0.385, 0.035),
    point(0.74, 0.754, 0.027),
    point(0.486, 0.868, 0.046),
    point(0.27, 0.694, 0.19),
    point(0.36, 0.48, 0.301),
    point(0.576, 0.551, 0.341),
  ])
  const curl = new T.Uniform(0)
  coat(tail, {
    curl,
    density: 16900,
    detail: 76,
    surface: (x, y, z) => {
      const t = (y + 1) / 2,
        c = path.getPoint(t),
        d = path.getTangent(t)
      const size =
        (0.235 - 0.05 * y - 0.065 * smooth(y, 0.65, 1)) *
        Math.min(2.35, 1 / Math.sqrt(1.001 - y * y))
      return c.add(point(x * d.y, -x * d.x, z).multiplyScalar(size))
    },
    pigment: (x, y, z) => {
      // y 沿尾根走向尾尖，-x 指向弯曲内侧。把浅色毛从内侧绕到卷尾正面。
      const edge = -x + 0.44 * y + 0.64 * z
      const tip = smooth(y, 0.69, 0.97)
      return color(black)
        .lerp(color(ginger), smooth(edge, 0.43, 1.14))
        .lerp(color('#ffe0b2'), smooth(edge, 1.05, 1.46))
        .lerp(color('#492e22'), 0.8 * tip)
        .multiplyScalar(0.43 + 0.32 * smooth(y, -0.86, -0.12))
    },
    comb: (_, y) => path.getTangent((y + 1) / 2).multiplyScalar(0.157 - 0.09 * smooth(y, 0.72, 1)),
  })
  return { tail, curl }
}
function addPaw(parent: T.Group, s: number, back: boolean) {
  const foot = group(parent, 0, 0, 0)
  // 只增大脚掌横截面，保持腕关节和脚底高度，落地与握手仍用原来的支点。
  foot.scale.set(back ? 1.075 : 1.119, 1, 1.07)
  foot.rotation.y = s * (back ? 0.55 : 0.126)
  coat(foot, {
    density: 2300,
    surface: (x, y, z) =>
      point(0.178 * x * (1 + 0.079 * z), 0.137 * y + 0.029 - 0.039 * z, 0.242 * z),
    pigment: (x, y, z) =>
      color('#d99351')
        .lerp(color(ivory), smooth(z - y * 0.62, -0.75, 0.47))
        .multiplyScalar(
          (0.6 + 0.35 * y) * (0.98 - 0.47 * g(Math.abs(x) - 0.315, 0.104) * smooth(z, 0.39, 0.87)),
        ),
    comb: (x, y) =>
      point(0.016 * x, -0.012 + y * 0.028, 0.047).multiplyScalar(
        0.45 + 0.55 * smooth(y, -0.9, -0.32),
      ),
  })
  for (const i of [-1, 0, 1]) {
    const toe = group(foot, i * 0.104, -0.006, 0.152 - Math.abs(i) * 0.035)
    coat(toe, {
      density: 450,
      detail: 20,
      surface: (x, y, z) => point(x * 0.085, y * 0.106, z * 0.136),
      pigment: (_, y, z) => color(ivory).multiplyScalar(0.63 + 0.31 * y + 0.113 * z),
      comb: (_, y) => point(0, -0.019, 0.026).multiplyScalar(0.5 + 0.5 * smooth(y, -0.85, -0.4)),
    })
  }
  if (!back) {
    oval(foot, '#533335', 0, -0.103, -0.026, 0.114, 0.026, 0.089)
    for (const i of [-1, 0, 1]) {
      oval(foot, '#795050', i * 0.102, -0.103, 0.149 - Math.abs(i) * 0.04, 0.046, 0.021, 0.057)
    }
  }
  return foot
}
function addLeg(body: T.Group, s: number) {
  const hip = group(body, s * 0.533, -0.374, -0.217)
  coat(hip, {
    density: 5700,
    surface: (x, y, z) => point(0.317 * x + 0.04 * s * y, 0.417 * y, 0.418 * z + 0.072 * y),
    pigment: (_, y, z) =>
      color(black)
        .lerp(color(ginger), smooth(-y + 0.19 * z, 0.37, 0.88))
        .multiplyScalar(0.76 + 0.21 * y),
    comb: (x, _, z) => point(0.051 * x, -0.096, 0.052 * z),
  })
  const back = addPaw(hip, s, true)
  back.position.set(s * 0.076, -0.374, 0.284)
  const arm = group(body, s * 0.303, 0.176, 0.363)
  coat(arm, {
    density: 7800,
    detail: 60,
    surface: (x, y, z) => {
      const width = 0.206 * (1 + 0.213 * y) * (1 + 0.718 * g(y + 0.79, 0.289))
      return point(
        width * x + s * (0.029 * g(y - 0.36, 0.35) - 0.028),
        0.526 * y - 0.399,
        width * z - 0.12 * y + 0.087,
      )
    },
    pigment: (x, y, z) => {
      const edge = -y + 0.17 * z - 0.15 * s * x
      const c = color(black).lerp(color(ginger), smooth(edge, -0.105, 0.28))
      c.lerp(color(ivory), smooth(edge, 0.47, 0.82))
      return c.multiplyScalar(0.64 + 0.22 * z + 0.075 * x * s - 0.45 * smooth(y, 0.15, 0.845))
    },
    comb: (x, y, z) => point(0.023 * x, -0.076, 0.026 * z + 0.019),
  })
  const foot = addPaw(arm, s, false)
  foot.position.set(-s * 0.012, -0.906, 0.27)
  return { arm, foot, hip, back }
}
function torso(dog: T.Group) {
  const body = group(dog, 0, 0.826, -0.127)
  const chest = group(body)
  const chestFur = coat(chest, {
    density: 29000,
    detail: 80,
    surface: (x, y, z) =>
      point(0.607 * x * (1 - 0.08 * y), 0.821 * y + 0.041, 0.613 * z + 0.221 * y + 0.02),
    pigment: (x, y, z) => {
      const mask =
        z - 0.616 - 0.32 * Math.abs(x) + 0.078 * g(y - 0.36, 0.31) - 0.142 * g(y + 0.14, 0.22)
      const c = color(black).lerp(color('#d4aa78'), smooth(mask, -0.053, 0.034))
      // 把胸前的白毛收成 V 形，在两条前腿之间留出深色边界。
      const bib = smooth(y + 0.357 - 0.61 * Math.abs(x), -0.078, 0.091)
      c.lerp(color(ivory), smooth(mask, -0.004, 0.101))
      c.lerp(color(black), 1 - bib)
      const ao =
        (1 - 0.57 * smooth(y, 0.076, 0.52)) *
        (0.47 + 0.42 * smooth(y, -0.85, -0.29)) *
        (1 - 0.72 * g(Math.abs(x) - 0.43, 0.222) * g(y + 0.39, 0.58))
      return c.multiplyScalar(ao)
    },
    comb: (x, y, z) => {
      const fluff = smooth(z, 0.42, 0.94) * g(y + 0.04, 0.44)
      return point(
        0.121 * x + 0.039 * fluff * Math.sin(x * 14 + y * 6),
        -0.117 - 0.075 * fluff,
        (0.061 + 0.029 * fluff) * z,
      )
    },
  })
  const collar = shape(chest, new T.TorusGeometry(0.512, 0.056, 18, 80), '#ba301c', 0, 0.496, 0.184)
  collar.rotation.x = 1.42
  collar.scale.z = 1.4
  const tag = group(chest, 0, 0.386, 0.768)
  const loop = shape(tag, new T.TorusGeometry(0.053, 0.012, 12, 28), '#ffbc55', 0, 0.068, 0, 0.5)
  loop.rotation.y = 0.3
  oval(tag, '#bc711d', 0, -0.047, 0.008, 0.098, 0.098, 0.024, 0.62)
  oval(tag, '#f6b644', 0, -0.047, 0.027, 0.084, 0.084, 0.013, 0.53)
  // 用一个掌垫和四颗小椭球拼出吊牌上的立体爪印。
  const emboss = '#af5b17'
  oval(tag, emboss, 0, -0.063, 0.041, 0.036, 0.025, 0.005)
  for (const s of sides) {
    oval(tag, emboss, s * 0.019, -0.024, 0.04, 0.012, 0.016, 0.005)
    oval(tag, emboss, s * 0.045, -0.042, 0.04, 0.01, 0.014, 0.004)
  }
  const { tail, curl } = addTail(body)
  const paws = sides.map((s) => addLeg(body, s))
  return { body, chest, chestFur, collar, tag, tail, curl, paws }
}

// 每个场景只调用一次。身体和头同属 dog，爪子跟随身体，眼睛、耳朵和信件跟随头。
// 地面阴影与球留在场景下，狗抬起或转圈时，它们仍能独立运动。
export function makeShiba(scene: T.Scene) {
  const dog = group(scene)
  const { body, chest, chestFur, collar, tag, tail, curl, paws } = torso(dog)
  const head = group(dog, 0, 2.051, 0.109)
  skull(head)
  const ears = sides.map((s) => addEar(head, s))
  const eyes = sides.map((s) => addEye(head, s))
  const { moveJaw, nose } = muzzle(head)
  const kit = codingKit(dog, head)
  const dress = wardrobe(head, chest, paws, collar, chestFur)
  const touches = touchMap({ head, ears, nose, chest, paws, tail, kit })
  const shadow = new T.Mesh(
    new T.PlaneGeometry(3.24, 0.73),
    new T.ShaderMaterial({
      vertexShader:
        'varying vec2 v; void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      // 外圈模拟散射的环境阴影，中心留下较窄的接触阴影。两者在平面边缘都降到零。
      fragmentShader: `
        varying vec2 v;
        void main(){
          vec2 p = v * 2. - 1.;
          float falloff = max(0.,1.-dot(p,p));
          float alpha = .24*pow(falloff,2.) + .26*pow(falloff,6.);
          gl_FragColor=vec4(.14,.095,.071,alpha);
        }`,
      transparent: true,
      depthWrite: false,
    }),
  )
  shadow.position.set(0.035, -0.043, -0.15)
  scene.add(shadow)
  // 大阴影表示身体离地面的整体关系，小阴影跟随各只爪子，抬爪时单独隐藏。
  const contacts = sides.map((s) => {
    const front = shadow.clone(),
      back = shadow.clone()
    front.scale.set(0.23, 0.29, 1)
    back.scale.set(0.19, 0.25, 1)
    front.position.set(0.306 * s - 0.079, -0.055, 0.015)
    back.position.set(0.601 * s + 0.037, -0.004, -0.1)
    scene.add(front, back)
    return { front, back }
  })
  const showPost = post(head, tag, front(0, -0.36) + 0.012)
  let parcel = '',
    mail = 0
  const showBall = makeBall(scene)
  const wrist = new T.Vector3()
  const pawCenter = new T.Vector3()
  let retracted = 0,
    affection = 0,
    drowsy = 0,
    greeting = 0,
    listen = 0,
    scent = 0,
    shake = 0,
    last = 0,
    closed = 0,
    hug = 0
  const swing = suspension()
  const follow = gazeMotion()
  let rest = 0,
    play = 0,
    ballTime = 0,
    wag = 0,
    breathPhase = 0
  const faceUp = new T.Quaternion()
  const relaxed = new T.Quaternion().setFromEuler(new T.Euler(-0.36, 0.23, 1.15))
  let rolling = 0
  const planted = steps(0, 1)
  let bow = 0,
    yawn = 0,
    scratch = 0,
    stroll = 0,
    walkAge = 0,
    facing = 1
  function animate(
    t: number,
    pose: Pose,
    x: number,
    y: number,
    elapsed: number,
    habit?: ReturnType<ReturnType<typeof idleClock>>,
    speed = 0,
    unread = false,
    hot = false,
  ) {
    // t、elapsed 和 dt 的单位都是秒，分别表示页面计时、当前动作进度和帧间隔。
    // 限制单步跨度，避免窗口长时间隐藏后，一帧就把所有弹簧和姿势过渡推进很远。
    const dt = Math.min(Math.max(0, t - last), 0.15)
    last = t
    const { type, hold, stroke } = kit.move(t, dt, pose === 'typing', pose === 'question')
    // 指数缓动每帧消除一部分剩余误差。系数依赖 dt，所以降帧后仍能在近似相同的时间内接近目标。
    const ease = 1 - Math.exp(-dt * 8)
    // 动作被打断时，把相应权重逐步降到 0，下一帧不必从完整伸展突然跳回坐姿。
    const age = habit?.age ?? 0
    const amount = smooth(age, 0.15, 1.35) * (1 - smooth(age, 3.05, 4.45))
    if (habit) facing = habit.direction
    bow += ((habit?.name === 'stretch' ? amount : 0) - bow) * ease
    // 入睡前约八秒先打一个哈欠，随后慢慢垂头、合眼。用户中途回来时姿势从当前权重平滑收回。
    const sleepyYawn =
      pose === 'drowsy' ? smooth(elapsed, 0, 1.1) * (1 - smooth(elapsed, 1.7, 3.1)) : 0
    // 进入睡姿的前半秒先保持合眼，等趴下的动画接管，避免阶段切换时突然睁眼。
    if (pose !== 'sleep' || rest > 0.5)
      drowsy += ((pose === 'drowsy' ? smooth(elapsed, 2, 6.6) : 0) - drowsy) * ease
    const nod = drowsy * (0.5 + 0.5 * Math.sin(t * 2.6))
    yawn += ((habit?.name === 'yawn' ? amount : sleepyYawn) - yawn) * ease
    listen += ((habit?.name === 'listen' ? amount : 0) - listen) * ease
    scent += ((habit?.name === 'sniff' ? amount : 0) - scent) * ease
    // 抖毛先从头开始，胸口和耳尖稍后跟上。用连续时钟驱动摆动，打断时只衰减幅度。
    shake +=
      ((habit?.name === 'shake' ? smooth(age, 0.4, 1.1) * (1 - smooth(age, 1.55, 2.6)) : 0) -
        shake) *
      ease
    const shiver = shake * Math.sin(t * 19)
    const snuffle = scent * (0.5 + 0.5 * Math.sin(t * 12))
    scratch += ((habit?.name === 'scratch' ? amount : 0) - scratch) * ease
    const rub = scratch * Math.sin(23 * t)
    if (habit?.name === 'walk') walkAge = age
    stroll += (Number(habit?.name === 'walk') - stroll) * ease
    const gait = stroll > 0.001 ? steps(walkAge, facing) : planted
    const offset = gait.x * stroll
    const sniff = g(walkAge - 2.24, 0.36) * stroll
    const turn =
      facing *
      stroll *
      (smooth(walkAge, 0, 0.5) - 2 * smooth(walkAge, 2.1, 2.95) + smooth(walkAge, 4, 4.7))
    const bob = stroll * (gait.feet[0].lift + gait.feet[1].lift)
    rolling = T.MathUtils.clamp(rolling + (pose === 'belly' ? dt : -dt) / 0.84, 0, 1)
    const belly = smooth(rolling, 0, 1)
    const touch = touchMotion(pose, elapsed)
    // 抖耳时头向同一侧歪，握爪时略向另一侧倾。尾巴在画面右侧，回头看时身体只转一小部分。
    const tilt = -0.32 * touch.ear + 0.15 * touch.paw
    const delivering = pose === 'news' || pose === 'jobs'
    if (delivering) parcel = pose
    mail += (Number(delivering) - mail) * ease
    // 送信前段用交替抬爪、起伏和缩放模拟靠近，落定后只保留嘴里的信和摇尾。窗口的实际位置不变。
    // 回复后先合上电脑，再小跑两步、举爪。与送信共用步态，但不挂信封。
    const reply = pose === 'reply'
    const run = reply
      ? smooth(elapsed, 0.28, 0.48) * (1 - smooth(elapsed, 0.91, 1.32))
      : delivering
        ? smooth(elapsed, 0.04, 0.25) * (1 - smooth(elapsed, 1.16, 1.65))
        : 0
    const notice = reply
      ? smooth(elapsed, 1.05, 1.34) * (1 - smooth(elapsed, 1.78, 2.18))
      : pose === 'notice'
        ? smooth(elapsed, 0, 0.28) * (1 - smooth(elapsed, 1.56, 2.1))
        : 0
    const celebrate = pose === 'cheer' || pose === 'commit'
    const spin = celebrate ? smooth(elapsed, 0.18, 1.32) : 0
    const skip = Math.sin(spin * Math.PI)
    const stride = 4 * Math.PI * elapsed
    const bound = run * Math.abs(Math.sin(stride))
    const happy = pose === 'belly' || pose === 'pat' || pose === 'hug' || celebrate
    const active = pose === 'play'
    const breathing = pose === 'breathe'
    affection += (Number(happy) - affection) * ease
    hug += (Number(pose === 'hug') - hug) * ease
    const { lift: held, angle, cushion } = swing(dt, pose === 'drag', speed)
    const sway = (angle + 0.037 * held * Math.sin(t * 4.6)) * (1 - belly)
    // 共用休息进度 rest，但把前爪和下巴的过渡区间错开。先放爪再枕上去，起身时自然按反方向执行。
    // 从趴睡回到清醒时先撑起身体，再轻快地摇尾，不额外插入会抢占提醒的动作。
    if (rest === 1 && pose === 'idle') greeting = 1
    greeting = pose === 'idle' ? Math.max(0, greeting - dt / 2.5) : 0
    rest = T.MathUtils.clamp(rest + (pose === 'sleep' ? dt / 1.26 : -dt / 0.81), 0, 1)
    const settle = smooth(rest, 0, 0.81)
    const pillow = smooth(rest, 0.23, 1)
    const sleepy = smooth(rest, 0.15, 0.72)
    const sleep = settle * 0.48 + pillow * 0.52
    play += (Number(active) - play) * ease
    ballTime = active ? elapsed : ballTime + dt
    const ball = showBall(ballTime, play * (1 - sleep))
    const chase = play * (1 - sleep)
    const aim = T.MathUtils.clamp(ball.x, -1, 1)
    // 几种强动作会压低鼠标的影响。玩球时视线改追球，用不同的响应速度让眼睛先动、脖子再跟上。
    const attention =
      (1 - sleep) *
      (1 - play) *
      (1 - affection) *
      (1 - Math.max(stroll, bow, scratch, yawn, listen, scent, shake))
    const { glanceX, glanceY, yaw, pitch } = follow(
      dt,
      x * attention,
      y * attention,
      chase,
      aim,
      ball.air,
    )
    breathPhase += dt * (2.43 - 0.89 * sleepy + 0.58 * chase)
    const inhale = breathing ? -Math.cos((elapsed * Math.PI) / 4) : Math.sin(breathPhase)
    const curiosity = listen * facing
    const blink = Math.max(g(((t + 1.04) % 4.7) - 0.5, 0.09), g(((t + 1.07) % 8.27) - 0.5, 0.086))
    closed +=
      (Number(
        sleepy > 0.37 ||
          affection > 0.38 ||
          breathing ||
          yawn > 0.36 ||
          scratch > 0.44 ||
          touch.achoo > 0.24 ||
          bow > 0.6,
      ) -
        closed) *
      (1 - Math.exp(-dt * 11))
    const pounce = (1 - smooth(ball.air, 0, 0.62)) * chase
    dog.scale.setScalar(1 - 0.145 * run * (1 - smooth(elapsed, 0.25, 1.55)))
    dog.rotation.order = 'YXZ'
    dog.rotation.x = -1.43 * belly
    dog.rotation.z = sway
    dog.rotation.y =
      -0.166 -
      0.65 * type +
      0.19 * hold +
      yaw * 0.207 -
      0.314 * settle +
      chase * 0.166 +
      1.245 * belly +
      0.16 * mail +
      0.23 * touch.wag +
      2 * Math.PI * spin
    dog.position.x = 0.26 * type + offset + 1.285 * belly + 1.73 * Math.sin(sway)
    dog.position.z = 0.51 * belly
    dog.position.y =
      0.65 * belly -
      0.12 * Math.sin(Math.PI * belly) +
      held * 0.31 +
      0.077 * bound +
      0.122 * skip * Math.abs(Math.sin(elapsed * 11))
    body.position.set(
      0,
      0.826 +
        inhale * 0.011 -
        0.251 * settle -
        0.065 * pounce -
        0.17 * bow +
        0.31 * bob -
        0.104 * cushion,
      -0.127 - 0.205 * settle,
    )
    chest.rotation.z = 0.067 * shake * Math.sin(t * 19 - 0.84)
    chest.rotation.x = 1.265 * settle + 0.098 * pounce + 0.92 * bow + 0.35 * sniff
    // 衣服和项圈都挂在 chest 下，横向一起加宽，避免身体穿过衣片。
    chest.scale.set(1.072 + 0.081 * settle, 1 + 0.025 * inhale + 0.099 * settle, 1 - 0.107 * settle)
    head.rotation.order = 'YXZ'
    head.rotation.y =
      yaw +
      0.19 * type +
      0.066 * Math.sin(t * 1.35) * (1 - sleep) +
      0.074 +
      0.205 * sleep +
      0.48 * turn +
      0.29 * shiver +
      facing * (0.23 * listen + 0.19 * scent) +
      0.96 * touch.wag +
      0.17 * touch.ear -
      0.27 * facing * scratch
    head.rotation.x =
      pitch +
      type * (0.25 + 0.025 * stroke) -
      0.28 * touch.inhale +
      0.44 * touch.achoo +
      0.19 * touch.wag -
      0.081 * mail +
      0.036 * bound -
      0.37 * yawn +
      0.17 * bow +
      0.39 * sniff +
      0.13 * drowsy +
      0.115 * nod +
      0.16 * scent +
      0.06 * snuffle -
      0.13 * listen -
      0.039 * affection +
      0.239 * pillow +
      0.018 * Math.sin(t * 2) * (1 - sleep) -
      0.062
    head.rotation.z =
      0.073 +
      tilt +
      0.174 * hold -
      notice * 0.22 +
      0.07 * run * Math.sin(stride) -
      sway * 0.61 -
      0.31 * curiosity +
      0.22 * shiver -
      facing * (0.49 * scratch + 0.05 * rub) +
      0.027 * Math.sin(t * 1.59) * (1 - sleep) +
      affection * 0.117 * Math.sin(t * 5) -
      0.149 * pillow -
      0.185 * aim * chase
    // 翻身时先用躯干旋转的逆变换，把期望的朝向换成头部局部旋转，再用球面插值平滑过渡。
    if (belly > 0)
      head.quaternion.slerp(faceUp.copy(dog.quaternion).invert().multiply(relaxed), belly)
    head.position.set(
      0.148 * aim * chase - 0.025 * settle + 0.14 * turn + facing * scratch * 0.1,
      2.051 +
        inhale * (breathing ? 0.064 : 0.014) -
        1.058 * sleep +
        affection * 0.037 +
        0.066 * touch.inhale -
        0.206 * touch.achoo -
        0.162 * pounce -
        0.73 * bow -
        0.3 * sniff -
        0.105 * drowsy -
        0.08 * nod -
        0.117 * scent -
        0.047 * snuffle -
        0.235 * scratch +
        0.42 * bob -
        0.188 * cushion -
        0.18 * held,
      0.109 + 0.672 * sleep + 0.162 * pounce + 0.52 * bow + 0.17 * sniff + 0.16 * scent,
    )
    retracted +=
      (Number(sleepy > 0.22 || breathing || drowsy > 0.28 || scent > 0.35) - retracted) * ease
    const call = notice * (g(elapsed - 0.45, 0.13) + g(elapsed - 0.92, 0.13))
    // 低头前收好舌头，抬头后再伸出，避免从上方看见舌头穿过下唇。
    const sneeze = Math.min(1, touch.inhale + touch.achoo)
    moveJaw(
      Math.max(retracted, mail, sneeze),
      t,
      Math.max(yawn, call * 0.65),
      hot && pose === 'idle' && !habit,
    )
    showPost(parcel, unread, t, mail, bound)
    tag.rotation.z =
      0.77 * sway +
      0.06 * Math.sin(t * 2.35) +
      0.17 * affection * Math.sin(t * 5) -
      0.23 * aim * chase
    tag.position.z = 0.768 - 0.35 * settle
    tag.visible = settle + bow < 0.39
    wag +=
      dt *
      (6.15 +
        6.5 * greeting +
        9 * touch.wag +
        5.4 * notice +
        4.6 * mail +
        6 * affection +
        5.85 * chase)
    tail.position.set(0.34 - 0.061 * settle, -0.561 + 0.263 * settle, -0.401 - 0.154 * settle)
    tail.position.y += 0.47 * bow
    // 向画面右侧迈步时把尾巴转到身后，避免超出正交相机的取景范围。
    tail.rotation.y = 1.93 * Math.max(0, offset) + 2.45 * Math.max(0, sway)
    const amplitude =
      (0.116 +
        0.21 * greeting +
        0.295 * touch.wag +
        0.16 * notice +
        0.125 * mail +
        0.134 * affection +
        0.135 * chase) *
      (1 - sleep)
    tail.rotation.z =
      0.011 + 0.16 * touch.wag + Math.sin(wag) * amplitude - 0.232 * settle - 0.24 * held
    // 卷尾慢半拍赶上尾根。相位差让它在换向时弯曲，入睡后振幅和弯曲量一起归零。
    curl.value = 0.32 * amplitude * (Math.sin(wag - 0.84) - Math.sin(wag))
    tail.rotation.x = 0.163 * Math.sin(wag * 0.61) * (1 - sleep) - 0.165 * settle
    shadow.position.x = 0.035 + 0.26 * type + 0.058 * settle + offset
    shadow.scale.x = dog.scale.x + 0.211 * settle + 0.4 * belly
    shadow.scale.y = 1 - 0.53 * held
    shadow.position.x += 1.5 * sway
    for (let i = 0; i < 2; i++) {
      const s = sides[i]
      const amount = Math.max(blink, closed, touch.achoo, smooth(drowsy, 0.43, 0.87), 0.95 * shake)
      const { eye, lid } = eyes[i]
      eye.scale.y = Math.max(0.01, 1 - amount)
      eye.visible = amount < (drowsy > 0.35 || shake > 0.35 ? 0.55 : 0.83)
      lid.visible = !eye.visible
      eye.position.x = glanceX * 0.029
      eye.position.y = -glanceY * 0.021
      lid.scale.y = 1 - 2 * Math.max(sleepy, smooth(drowsy, 0.27, 0.61))
      const twitch = g(((t + 2.4 * i) % 6.25) - 1, 0.193)
      // 只折下被碰到的那只耳朵。先折一次，随后小幅回弹两次。
      const flick = Math.max(0, s * touch.ear) * (0.54 - 0.28 * Math.cos(16 * elapsed))
      ears[i].rotation.z =
        -s *
        (0.218 +
          flick +
          0.33 * affection +
          0.446 * sleep +
          (s === facing ? -0.117 : 0.16) * listen +
          0.21 * drowsy +
          0.23 * shake * Math.sin(t * 19 - 1.24 + i * 0.33) +
          0.078 * twitch +
          0.119 * pounce +
          0.29 * yawn +
          0.23 * held +
          0.14 * cushion +
          (s === facing ? 0.61 * scratch + 0.14 * rub : 0))
      ears[i].rotation.x = 0.1 + 0.083 * Math.sin(t * 2 + i) * (1 - sleep) + 0.074 * twitch
      const { arm, foot, hip, back } = paws[i]
      const handshake = Math.max(0, s * touch.paw)
      const sign = i === 1 ? hold : 0
      const wave =
        (i === 0 ? notice * (0.92 + 0.08 * Math.sin(t * 13)) : 0) +
        handshake * (0.94 + 0.06 * Math.sin(elapsed * 12))
      const trot = (run + skip) * Math.max(0, s * Math.sin(stride))
      const rearStep = (run + skip) * Math.max(0, -s * Math.sin(stride))
      const dangle = held * Math.sin(5.4 * t + i * Math.PI)
      back.rotation.x = 0.52 * held + 0.21 * dangle
      back.position.y = -0.374 - 0.049 * held
      back.position.z = 0.284 - 0.158 * held
      const step = gait.feet[i],
        hind = gait.feet[1 - i]
      const itching = s === facing ? scratch : 0
      const kick = s === facing ? rub : 0
      const pedal = Math.sin(t * 6 + i * Math.PI) * belly
      hip.rotation.x = 0.14 * dangle - 0.58 * belly + 0.38 * pedal - 2.02 * itching - 0.21 * kick
      hip.position.set(
        s * (0.559 + 0.046 * settle + 0.25 * itching + 0.055 * held) + hind.x * stroll - offset,
        0.452 -
          body.position.y +
          0.11 * rearStep +
          hind.lift * stroll +
          0.29 * itching +
          0.089 * kick,
        -0.217 - 0.287 * settle + 0.52 * itching,
      )
      const { raise, tap, recoil } = ball.impulse(s)
      const swat = chase * (raise * 1.103 + tap * 0.553 + recoil * 0.457)
      const reach = 0.987 * settle + 0.83 * bow
      arm.rotation.order = 'XYZ'
      arm.rotation.x =
        -reach -
        1.45 * sign -
        type * (0.76 + 0.175 * s * stroke) -
        1.5 * wave -
        0.57 * trot -
        1.81 * hug -
        0.15 * held +
        0.14 * dangle -
        0.31 * cushion -
        0.93 * belly +
        0.21 * pedal -
        swat * 0.826
      arm.rotation.z =
        s *
          (0.61 * sign +
            0.33 * wave +
            handshake * (0.19 + 0.18 * Math.sin(elapsed * 10)) +
            0.718 * hug +
            0.129 * held +
            0.133 * settle +
            0.15 * cushion +
            0.468 * swat) +
        step.x * stroll -
        offset
      // 先旋转腕部相对于肩膀的向量，再用目标离地高度减去向量的 Y 分量，反推肩高。
      // 这是一种简单的反向求解。伸腿时脚掌可以贴地，抬爪时再混合到自由摆动的肩高。
      wrist.copy(foot.position).applyQuaternion(arm.quaternion)
      const grounded = 0.115 - wrist.y
      const lifted = Math.max(type, sign, wave, hug, held, belly, Math.min(1, swat * 2))
      arm.position.set(
        s * (0.303 + 0.039 * settle),
        T.MathUtils.lerp(grounded, 1.002 + 0.085 * held - 0.123 * chase - 0.098 * belly, lifted) -
          body.position.y +
          step.lift * stroll +
          0.173 * trot,
        0.363 + 0.318 * settle + 0.12 * swat + 0.21 * bow,
      )
      foot.rotation.x =
        0.72 * type +
        0.64 * held -
        0.31 * handshake -
        0.11 * dangle +
        0.31 * cushion +
        0.62 * belly +
        0.37 * trot +
        reach +
        0.38 * swat
      foot.rotation.z = -s * 0.137 * settle
      // 牌柄和手腕都在狗的局部坐标里。只复制平移，避免手掌转向镜头时把问号也翻倒。
      if (i === 1 && kit.handle.visible) {
        kit.handle.position.copy(arm.position).add(wrist).add(body.position)
        kit.handle.position.z -= 0.05
      }
      const contact = contacts[i]
      pawCenter.copy(arm.position).add(wrist).add(body.position).applyQuaternion(dog.quaternion)
      contact.front.position.set(pawCenter.x + offset, -0.036 - 0.075 * settle, 0.045)
      contact.front.scale.x = 0.248 + 0.075 * settle
      contact.front.visible = trot < 0.2 && step.lift * stroll < 0.06 && lifted < 0.32 && !celebrate
      pawCenter.copy(hip.position).add(body.position).applyQuaternion(dog.quaternion)
      contact.back.visible =
        rearStep < 0.2 && held < 0.15 && belly < 0.1 && itching < 0.1 && hind.lift * stroll < 0.06
      contact.back.position.x = 0.26 * type + offset + pawCenter.x + s * 0.068
      contact.back.position.y = -0.004 + 0.032 * settle
    }
  }
  return { animate, touches, dress }
}
