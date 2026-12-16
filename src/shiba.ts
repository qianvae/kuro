import { post } from './post'
import { makeBall } from './ball'
import * as T from 'three'
import { coat, point, smooth, gauss as g, color, black, ivory, ginger } from './coat'

import { steps, suspension, type idleClock } from './motion.mjs'

const sides = [-1, 1]
export type Pose =
  | 'jobs'
  | 'news'
  | 'idle'
  | 'belly'
  | 'pat'
  | 'hug'
  | 'sleep'
  | 'drag'
  | 'breathe'
  | 'cheer'
  | 'notice'
  | 'play'
function group(parent: T.Object3D, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  parent.add(g)
  g.position.set(x, y, z)
  return g
}
function shape(
  parent: T.Object3D,
  geo: T.BufferGeometry,
  color: string,
  x: number,
  y: number,
  z: number,
  shine = 0,
) {
  const material = new T.MeshStandardMaterial({ color, roughness: 1 - shine, metalness: 0 })
  const obj = new T.Mesh(geo, material)
  parent.add(obj)
  obj.position.set(x, y, z)
  return obj
}
function oval(
  parent: T.Object3D,
  color: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  shine = 0,
) {
  return shape(parent, new T.SphereGeometry(1, 40, 28).scale(w, h, d), color, x, y, z, shine)
}
function arc(parent: T.Object3D, color: string, points: number[][], size: number) {
  const path = new T.CatmullRomCurve3(points.map(([x, y, z]) => point(x, y, z)))
  return shape(parent, new T.TubeGeometry(path, 32, size, 10, false), color, 0, 0, 0)
}

// The muzzle is a relief in the skull surface. Use its depth for lips,
// whisker roots and nostrils so they stay attached as the head turns.
const smile = (x: number) =>
  -0.329 - 0.051 * g(Math.abs(x) - 0.141, 0.124) + 0.013 * smooth(Math.abs(x), 0.21, 0.36)
const cheekWidth = (y: number) => 0.865 * (1 - 0.052 * y + 0.073 * g(y + 0.24, 0.305))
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
function facePaint(x: number, y: number, z: number) {
  const u = Math.abs(x)
  const frontMask = smooth(z, 0.03, 0.56)
  const edge = -0.27 + 0.235 * g(u - 0.774, 0.171) + 0.26 * g(u, 0.286) - y - 0.54 * (1 - frontMask)
  const brow = g(u - 0.331, 0.112) * g(y - 0.361 + (u - 0.343) * 0.176, 0.104) * frontMask
  const eye = g(u - 0.41, 0.195) * g(y - 0.03, 0.18) * frontMask
  const temple = g(u - 0.654, 0.24) * g(y + 0.12, 0.23)
  const f = color(black).lerp(color('#47372e'), 0.25 * temple + 0.063 * g(y, 0.56))
  f.lerp(color('#a8734c'), 0.146 * smooth(edge, -0.17, 0.04))
  f.lerp(color('#f4c88b'), smooth(brow, 0.084, 0.79))
  f.lerp(color('#edc494'), smooth(edge, -0.04, 0.057))
  f.lerp(color(ivory), smooth(edge, 0.006, 0.108))
  f.multiplyScalar(1 - 0.84 * eye)
  // Warm shadows where the ears, chin and nose occlude the coat.
  f.multiplyScalar(1 - 0.52 * g(u - 0.695, 0.28) * g(y - 0.699, 0.24))
  f.multiplyScalar(1 - 0.52 * g(u, 0.22) * g(y + 0.292, 0.155) * frontMask)
  f.multiplyScalar(1 - 0.75 * g(y + 0.499, 0.067) * g(u, 0.36) * frontMask)
  // Let the projecting muzzle cast a soft shadow into the ruff.
  f.multiplyScalar(1 - 0.18 * g(y + 0.595, 0.157) * g(u, 0.41) * frontMask)
  f.multiplyScalar(1 - 0.2 * smooth(-y, 0.72, 0.99))
  return f
}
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
          smooth(lipDistance, 0.023 + 0.092 * g(cheek, 0.179), 0.081 + 0.091 * g(cheek, 0.179))) *
        (1 - smooth(cheek, 0.369, 0.45))
      const ruff = g(y + 0.34, 0.38) * smooth(u, 0.34, 0.82)
      const length =
        (1 - 0.985 * clip) *
        (0.066 + 0.099 * ruff + 0.014 * g(y + 0.66, 0.15)) *
        (1 - 0.734 * g(y + 0.39, 0.21) * g(x, 0.41)) *
        (1 - 0.84 * g(u - 0.4, 0.19) * g(y - 0.024, 0.15))
      return point(
        (1.2 + 0.31 * ruff) * x,
        0.84 * Math.tanh((y - 0.08) * 4) - 0.14,
        -0.42 + 0.18 * z,
      )
        .normalize()
        .multiplyScalar(length)
    },
  })
}
function addEar(head: T.Group, s: number) {
  const ear = group(head, s * 0.565, 0.581, -0.115)
  ear.rotation.y = -s * 0.21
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
      const earColor = color('#271e21').lerp(color('#f6b5a1'), 0.66 * inner)
      earColor.lerp(color('#ffe4bc'), 0.48 * g(z - 0.65, 0.124) * g(y + 0.17, 0.735))
      return earColor.multiplyScalar(0.29 + 0.68 * smooth(y, -0.2, 0.59))
    },
    comb: (x, y, z) => point(-x * 0.044, 0.04 + 0.032 * g(y, 0.4), 0.015 * z),
  })
  return ear
}
function addEye(head: T.Group, s: number) {
  const root = group(head, s * 0.364, 0.036, front(0.364, 0.036) + 0.062)
  root.rotation.y = s * 0.36
  root.rotation.z = s * 0.08
  const eye = group(root)
  // Rounded almond-shaped cornea, darker upper lid and graduated brown iris.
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
      smooth(d, 0.53, 0.77) * (1 - smooth(d, 0.72, 0.9)) * (1 - smooth(y, -0.6, 0.3)),
    )
    tint.lerp(color('#584740'), 0.4 * smooth(Math.abs(x), 0.74, 0.93))
    tint.lerp(color('#0d090b'), smooth(Math.abs(y), 0.67, 0.94))
    tint.lerp(color('#9eabbf'), 0.11 * g(y - 0.432, 0.174) * g(x, 0.87))
    colors.push(...tint.toArray())
    pos.setXYZ(i, 0.175 * x, 0.158 * y * (1 - 0.25 * x * x), 0.099 * z)
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  eye.add(new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true })))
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
  // Mouth corners sweep back along the sides of the muzzle.

  const lip = new T.PlaneGeometry(1, 1, 60, 12)
  const positions = lip.attributes.position
  const resting = positions.clone()
  const open = positions.clone()
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i) * 0.708
    const t = 0.5 - positions.getY(i)
    const fraction = t * (1 - (x / 0.355) ** 4)
    const y = smile(x) - (0.019 + 0.092 * g(x, 0.145)) * fraction
    positions.setXYZ(i, x, y, front(x, y) + 0.015)
    const gape = smile(x) - (0.028 + 0.235 * g(x, 0.18)) * fraction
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
    '#ec777b',
    0,
    -0.439,
    front(0, -0.401) + 0.021,
    0.094,
    0.103,
    0.038,
    0.22,
  )
  tongue.rotation.x = 0.59
  const groove = tongue.geometry.attributes.position
  for (let i = 0; i < groove.count; i++) {
    groove.setZ(
      i,
      groove.getZ(i) - 0.009 * g(groove.getX(i), 0.011) * smooth(groove.getY(i), -0.074, 0.016),
    )
  }
  tongue.geometry.computeVertexNormals()
  const nose = oval(head, '#181415', 0, -0.192, front(0, -0.19) + 0.044, 0.158, 0.107, 0.093, 0.48)
  const p = nose.geometry.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i)
    const nostril = g(Math.abs(x) - 0.078, 0.032) * g(y + 0.004, 0.024)
    p.setXYZ(i, x * (1 + 2.63 * y), y - 0.009 * g(x, 0.045), p.getZ(i) - 0.032 * nostril)
  }
  nose.geometry.computeVertexNormals()
  for (const s of sides) {
    oval(nose, '#080608', s * 0.078, -0.015, 0.062, 0.029, 0.019, 0.009)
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
  return (retracted: number, t: number, yawn: number) => {
    mouth.morphTargetInfluences![1] = yawn * (1 - retracted)
    tongue.rotation.x = 0.59 + 0.43 * yawn
    mouth.morphTargetInfluences![0] = retracted
    tongue.scale.y = (0.91 + 0.054 * Math.sin(t * 7)) * (1 - retracted)
    tongue.visible = retracted < 0.96
    tongue.position.y = -0.439 + 0.051 * retracted - 0.158 * yawn
    tongue.position.z = front(0, -0.401) + 0.021 - 0.1 * retracted - 0.17 * yawn
  }
}
function addTail(body: T.Group) {
  const tail = group(body, 0.34, -0.561, -0.401)
  const path = new T.CatmullRomCurve3([
    point(0, 0, 0),
    point(0.486, 0.085, 0.013),
    point(0.78, 0.38, 0.035),
    point(0.71, 0.706, 0.027),
    point(0.49, 0.791, 0.017),
    point(0.29, 0.659, 0.09),
    point(0.336, 0.481, 0.164),
    point(0.455, 0.455, 0.191),
  ])
  coat(tail, {
    density: 16900,
    detail: 76,
    surface: (x, y, z) => {
      const t = (y + 1) / 2,
        c = path.getPoint(t),
        d = path.getTangent(t)
      const size = (0.209 - 0.053 * y) * Math.min(2.35, 1 / Math.sqrt(1.001 - y * y))
      return c.add(point(x * d.y, -x * d.x, z).multiplyScalar(size))
    },
    pigment: (x, y) =>
      color(black)
        .lerp(color('#dcb989'), smooth(-x + 0.81 * y, 0.369, 0.938))
        .multiplyScalar(
          (0.47 + 0.54 * smooth(y, -0.86, -0.12)) * (1 - 0.49 * smooth(y, 0.51, 0.96)),
        ),
    comb: (_, y) => path.getTangent((y + 1) / 2).multiplyScalar(0.145),
  })
  return tail
}
function addPaw(parent: T.Group, s: number, back: boolean) {
  const foot = group(parent, 0, 0, 0)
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
      surface: (x, y, z) => point(x * 0.081, y * 0.102, z * 0.13),
      pigment: (_, y, z) => color(ivory).multiplyScalar(0.63 + 0.31 * y + 0.113 * z),
      comb: (_, y) => point(0, -0.019, 0.026).multiplyScalar(0.5 + 0.5 * smooth(y, -0.85, -0.4)),
    })
  }
  if (!back) {
    oval(foot, '#483130', 0, -0.103, -0.026, 0.104, 0.023, 0.081)
    for (const i of [-1, 0, 1]) {
      oval(foot, '#674442', i * 0.098, -0.103, 0.149 - Math.abs(i) * 0.04, 0.04, 0.017, 0.05)
    }
  }
  return foot
}
function addLeg(body: T.Group, s: number) {
  const hip = group(body, s * 0.533, -0.374, -0.217)
  coat(hip, {
    density: 5700,
    surface: (x, y, z) => point(0.291 * x + 0.04 * s * y, 0.393 * y, 0.418 * z + 0.072 * y),
    pigment: (_, y, z) =>
      color(black)
        .lerp(color(ginger), smooth(-y + 0.19 * z, 0.37, 0.88))
        .multiplyScalar(0.76 + 0.21 * y),
    comb: (x, _, z) => point(0.035 * x, -0.07, 0.039 * z),
  })
  const back = addPaw(hip, s, true)
  back.position.set(s * 0.076, -0.374, 0.284)
  const arm = group(body, s * 0.303, 0.176, 0.363)
  coat(arm, {
    density: 7800,
    detail: 60,
    surface: (x, y, z) => {
      const width = 0.206 * (1 + 0.213 * y) * (1 + 0.606 * g(y + 0.79, 0.289))
      return point(
        width * x + s * (0.029 * g(y - 0.36, 0.35) - 0.028),
        0.526 * y - 0.399,
        width * z - 0.12 * y + 0.087,
      )
    },
    pigment: (x, y, z) => {
      const edge = -y + 0.17 * z - 0.15 * s * x
      const c = color(black).lerp(color(ginger), smooth(edge, -0.105, 0.28))
      c.lerp(color(ivory), smooth(edge, 0.534, 0.886))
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
  coat(chest, {
    density: 29000,
    detail: 80,
    surface: (x, y, z) =>
      point(0.607 * x * (1 - 0.08 * y), 0.821 * y + 0.041, 0.613 * z + 0.221 * y + 0.02),
    pigment: (x, y, z) => {
      const mask =
        z - 0.616 - 0.32 * Math.abs(x) + 0.078 * g(y - 0.36, 0.31) - 0.142 * g(y + 0.14, 0.22)
      const c = color(black).lerp(color('#d4aa78'), smooth(mask, -0.053, 0.034))
      // White bib tapering to a V between the front legs.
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
        0.095 * x + 0.021 * fluff * Math.sin(x * 14 + y * 6),
        -0.096 - 0.047 * fluff,
        (0.052 + 0.024 * fluff) * z,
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
  // Embossed paw on the brass medallion.
  const emboss = '#af5b17'
  oval(tag, emboss, 0, -0.063, 0.041, 0.036, 0.025, 0.005)
  for (const s of sides) {
    oval(tag, emboss, s * 0.019, -0.024, 0.04, 0.012, 0.016, 0.005)
    oval(tag, emboss, s * 0.045, -0.042, 0.04, 0.01, 0.014, 0.004)
  }
  const tail = addTail(body)
  const paws = sides.map((s) => addLeg(body, s))
  return { body, chest, tag, tail, paws }
}

export function makeShiba(scene: T.Scene) {
  const dog = group(scene)
  const { body, chest, tag, tail, paws } = torso(dog)
  const head = group(dog, 0, 2.051, 0.109)
  skull(head)
  const ears = sides.map((s) => addEar(head, s))
  const eyes = sides.map((s) => addEye(head, s))
  const moveJaw = muzzle(head)
  const shadow = new T.Mesh(
    new T.PlaneGeometry(3, 0.68),
    new T.ShaderMaterial({
      vertexShader:
        'varying vec2 v; void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec2 v; void main(){float d=distance(v,vec2(.5)); gl_FragColor=vec4(.16,.09,.04,.58*pow(max(0.,1.-4.*d*d),2.2));}',
      transparent: true,
      depthWrite: false,
    }),
  )
  shadow.position.set(0.035, -0.043, -0.15)
  scene.add(shadow)
  // Small contact shadows under the paws, softened into the wider body shadow.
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
    yaw = 0,
    pitch = 0,
    glanceX = 0,
    glanceY = 0,
    last = 0,
    closed = 0,
    hug = 0
  const swing = suspension()
  let rest = 0,
    play = 0,
    ballTime = 0,
    wag = 0,
    breathPhase = 0
  const headCenter = new T.Vector3()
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
  return (
    t: number,
    pose: Pose,
    x: number,
    y: number,
    elapsed: number,
    habit?: ReturnType<ReturnType<typeof idleClock>>,
    speed = 0,
    unread = false,
  ) => {
    const dt = Math.min(Math.max(0, t - last), 0.15)
    last = t
    const ease = 1 - Math.exp(-dt * 8)
    // Fade interrupted movements back to neutral without snapping the skeleton.
    const age = habit?.age ?? 0
    const amount = smooth(age, 0.15, 1.35) * (1 - smooth(age, 3.05, 4.45))
    if (habit) facing = habit.direction
    bow += ((habit?.name === 'stretch' ? amount : 0) - bow) * ease
    yawn += ((habit?.name === 'yawn' ? amount : 0) - yawn) * ease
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
    const delivering = pose === 'news' || pose === 'jobs'
    if (delivering) parcel = pose
    mail += (Number(delivering) - mail) * ease
    // Three short bounds toward the viewer, then settle with the paper held by its fold.
    const run = delivering ? smooth(elapsed, 0.04, 0.25) * (1 - smooth(elapsed, 1.16, 1.65)) : 0
    const notice =
      pose === 'notice' ? smooth(elapsed, 0, 0.28) * (1 - smooth(elapsed, 1.56, 2.1)) : 0
    const spin = pose === 'cheer' ? smooth(elapsed, 0.18, 1.32) : 0
    const skip = Math.sin(spin * Math.PI)
    const stride = 4 * Math.PI * elapsed
    const bound = run * Math.abs(Math.sin(stride))
    const happy = pose === 'belly' || pose === 'pat' || pose === 'hug' || pose === 'cheer'
    const active = pose === 'play'
    const breathing = pose === 'breathe'
    affection += (Number(happy) - affection) * ease
    hug += (Number(pose === 'hug') - hug) * ease
    const { lift: held, angle, cushion } = swing(dt, pose === 'drag', speed)
    const sway = (angle + 0.037 * held * Math.sin(t * 4.6)) * (1 - belly)
    // Set the paws down before resting the chin. Reverse the same path on waking.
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
    const attention =
      (1 - sleep) * (1 - play) * (1 - affection) * (1 - Math.max(stroll, bow, scratch, yawn))
    const eyeEase = 1 - Math.exp(-dt * 24)
    glanceX += (x * attention + aim * chase - glanceX) * eyeEase
    glanceY += (y * attention + chase * (1 - ball.air) - glanceY) * eyeEase
    const neckEase = 1 - Math.exp(-dt * 5.8)
    yaw += (x * 0.51 * attention + aim * 0.62 * chase - yaw) * (active ? ease : neckEase)
    pitch +=
      (y * 0.285 * attention + (0.325 - 0.201 * ball.air) * chase - pitch) *
      (active ? ease : neckEase)
    breathPhase += dt * (2.43 - 0.89 * sleepy + 0.58 * chase)
    const inhale = breathing ? -Math.cos((elapsed * Math.PI) / 4) : Math.sin(breathPhase)
    const curiosity = pose === 'idle' ? Math.max(0, Math.cos(t * 0.48)) ** 16 : 0
    const blink = Math.max(g(((t + 1.04) % 4.7) - 0.5, 0.09), g(((t + 1.07) % 8.27) - 0.5, 0.086))
    closed +=
      (Number(
        sleepy > 0.37 ||
          affection > 0.38 ||
          breathing ||
          yawn > 0.36 ||
          scratch > 0.44 ||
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
      -0.166 +
      yaw * 0.207 -
      0.314 * settle +
      chase * 0.166 +
      1.245 * belly +
      0.16 * mail +
      2 * Math.PI * spin
    dog.position.x = offset + 1.285 * belly + 1.73 * Math.sin(sway)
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
    chest.rotation.x = 1.265 * settle + 0.098 * pounce + 0.92 * bow + 0.35 * sniff
    chest.scale.set(1 + 0.097 * settle, 1 + 0.025 * inhale + 0.099 * settle, 1 - 0.107 * settle)
    head.rotation.order = 'YXZ'
    head.rotation.y =
      yaw +
      0.066 * Math.sin(t * 1.35) * (1 - sleep) +
      0.074 +
      0.205 * sleep +
      0.48 * turn -
      0.27 * facing * scratch
    head.rotation.x =
      pitch -
      0.081 * mail +
      0.036 * bound -
      0.37 * yawn +
      0.17 * bow +
      0.39 * sniff -
      0.039 * affection +
      0.239 * pillow +
      0.018 * Math.sin(t * 2) * (1 - sleep) -
      0.062
    head.rotation.z =
      0.073 -
      notice * 0.22 +
      0.07 * run * Math.sin(stride) -
      sway * 0.61 -
      0.238 * curiosity -
      facing * (0.49 * scratch + 0.05 * rub) +
      0.027 * Math.sin(t * 1.59) * (1 - sleep) +
      affection * 0.117 * Math.sin(t * 5) -
      0.149 * pillow -
      0.185 * aim * chase
    // Keep the face turned toward the viewer as the spine rolls back.
    if (belly > 0)
      head.quaternion.slerp(faceUp.copy(dog.quaternion).invert().multiply(relaxed), belly)
    head.position.set(
      0.148 * aim * chase - 0.025 * settle + 0.14 * turn + facing * scratch * 0.1,
      2.051 +
        inhale * (breathing ? 0.064 : 0.014) -
        1.058 * sleep +
        affection * 0.037 -
        0.162 * pounce -
        0.73 * bow -
        0.3 * sniff -
        0.235 * scratch +
        0.42 * bob -
        0.188 * cushion -
        0.18 * held,
      0.109 + 0.672 * sleep + 0.162 * pounce + 0.52 * bow + 0.17 * sniff,
    )
    retracted += (Number(sleepy > 0.22 || breathing) - retracted) * ease
    const call = notice * (g(elapsed - 0.45, 0.13) + g(elapsed - 0.92, 0.13))
    moveJaw(Math.max(retracted, mail), t, Math.max(yawn, call * 0.65))
    showPost(parcel, unread, t, mail, bound)
    tag.rotation.z =
      0.77 * sway +
      0.06 * Math.sin(t * 2.35) +
      0.17 * affection * Math.sin(t * 5) -
      0.23 * aim * chase
    tag.position.z = 0.768 - 0.35 * settle
    tag.visible = settle + bow < 0.39
    wag += dt * (6.15 + 5.4 * notice + 4.6 * mail + 6 * affection + 5.85 * chase)
    tail.position.set(0.34 - 0.061 * settle, -0.561 + 0.263 * settle, -0.401 - 0.154 * settle)
    tail.position.y += 0.47 * bow
    // Curl the tail behind the haunch as the dog steps toward the right edge.
    tail.rotation.y = 1.93 * Math.max(0, offset) + 2.45 * Math.max(0, sway)
    tail.rotation.z =
      0.011 +
      Math.sin(wag) *
        (0.116 + 0.16 * notice + 0.125 * mail + 0.134 * affection + 0.135 * chase) *
        (1 - sleep) -
      0.232 * settle -
      0.24 * held
    tail.rotation.x = 0.163 * Math.sin(wag * 0.61) * (1 - sleep) - 0.165 * settle
    shadow.position.x = 0.035 + 0.058 * settle + offset
    shadow.scale.x = dog.scale.x + 0.211 * settle + 0.4 * belly
    shadow.scale.y = 1 - 0.53 * held
    shadow.position.x += 1.5 * sway
    for (let i = 0; i < 2; i++) {
      const s = sides[i]
      const amount = Math.max(blink, closed)
      const { eye, lid } = eyes[i]
      eye.scale.y = Math.max(0.01, 1 - amount)
      eye.visible = amount < 0.83
      lid.visible = !eye.visible
      eye.position.x = glanceX * 0.022
      eye.position.y = -glanceY * 0.017
      lid.scale.y = 1 - 2 * sleepy
      const twitch = g(((t + 2.4 * i) % 6.25) - 1, 0.193)
      ears[i].rotation.z =
        -s *
        (0.218 +
          0.33 * affection +
          0.446 * sleep +
          curiosity * 0.094 * i +
          0.078 * twitch +
          0.119 * pounce +
          0.29 * yawn +
          0.23 * held +
          0.14 * cushion +
          (s === facing ? 0.61 * scratch + 0.14 * rub : 0))
      ears[i].rotation.x = 0.1 + 0.083 * Math.sin(t * 2 + i) * (1 - sleep) + 0.074 * twitch
      const { arm, foot, hip, back } = paws[i]
      const wave = i === 0 ? notice * (0.92 + 0.08 * Math.sin(t * 13)) : 0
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
        s * (0.533 + 0.046 * settle + 0.25 * itching + 0.055 * held) + hind.x * stroll - offset,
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
          (0.33 * wave +
            0.718 * hug +
            0.129 * held +
            0.133 * settle +
            0.15 * cushion +
            0.468 * swat) +
        step.x * stroll -
        offset
      // Solve the shoulder height from the wrist offset so a planted paw
      // stays at ground level as the spine rotates and the foreleg extends.
      wrist.copy(foot.position).applyQuaternion(arm.quaternion)
      const grounded = 0.115 - wrist.y
      const lifted = Math.max(wave, hug, held, belly, Math.min(1, swat * 2))
      arm.position.set(
        s * (0.303 + 0.039 * settle),
        T.MathUtils.lerp(grounded, 1.002 + 0.085 * held - 0.123 * chase - 0.098 * belly, lifted) -
          body.position.y +
          step.lift * stroll +
          0.173 * trot,
        0.363 + 0.318 * settle + 0.12 * swat + 0.21 * bow,
      )
      foot.rotation.x =
        0.64 * held -
        0.11 * dangle +
        0.31 * cushion +
        0.62 * belly +
        0.37 * trot +
        reach +
        0.38 * swat
      foot.rotation.z = -s * 0.137 * settle
      const contact = contacts[i]
      pawCenter.copy(arm.position).add(wrist).add(body.position).applyQuaternion(dog.quaternion)
      contact.front.position.set(pawCenter.x + offset, -0.036 - 0.075 * settle, 0.045)
      contact.front.scale.x = 0.227 + 0.075 * settle
      contact.front.visible =
        trot < 0.2 && step.lift * stroll < 0.06 && lifted < 0.32 && pose !== 'cheer'
      pawCenter.copy(hip.position).add(body.position).applyQuaternion(dog.quaternion)
      contact.back.visible =
        rearStep < 0.2 && held < 0.15 && belly < 0.1 && itching < 0.1 && hind.lift * stroll < 0.06
      contact.back.position.x = offset + pawCenter.x + s * 0.068
      contact.back.position.y = -0.004 + 0.032 * settle
    }
    return head.getWorldPosition(headCenter)
  }
}
