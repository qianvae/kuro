/**
 * 程序化毛发。先把球面变为目标部位，再按变形后的表面积分配毛根，最后把每根毛写成细长三角形。
 * 这里的计算发生在建模阶段。运行中整组几何体跟随骨架移动，避免每帧重复采样。
 */
import * as T from 'three'

export const point = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
export const smooth = (x: number, lo: number, hi: number) => T.MathUtils.smoothstep(x, lo, hi)
export const gauss = (x: number, w: number) => Math.exp(-(x * x) / (w * w))
export const color = (hex: string) => new T.Color(hex)
export const black = '#19191d',
  ivory = '#fffdfb',
  ginger = '#d09a62'

type Fur = {
  surface: (x: number, y: number, z: number) => T.Vector3
  pigment: (x: number, y: number, z: number) => T.Color
  // 向量方向决定毛往哪里梳，向量长度决定基础毛长。
  comb: (x: number, y: number, z: number) => T.Vector3
  density: number
  detail?: number
  // 仅卷尾传入弯曲量。毛根与底层皮肤共享材质，动画只更新这个数值。
  curl?: T.Uniform<number>
}

// 皮肤和毛发使用相近的表面法线做柔和的漫反射和轮廓光，减少细毛转动时闪烁。
// 着色器中 soft 分支会压缩白毛高光，让亮处仍看得见毛束层次。
function material(curl?: T.Uniform<number>) {
  return new T.ShaderMaterial({
    defines: curl ? { CURL: 1 } : {},
    uniforms: curl ? { curl } : {},
    vertexColors: true,
    side: T.DoubleSide,
    vertexShader: `
   #ifdef CURL
     uniform float curl;
   #endif
   varying vec3 shaded;
   void main(){
     vec3 n = normalize(normalMatrix*normal);
     float sun = max(0., dot(n,normalize(vec3(-.46,.88,.46))));
     float sky = n.y*.5+.5;
     float rim = pow(1.0-clamp(abs(n.z),0.,1.),2.4)*max(.0,dot(n,normalize(vec3(.86,.56,.12))));
     vec3 diffuse = vec3(.48,.407,.345)+vec3(.31,.36,.48)*sky+vec3(.60,.52,.44)*sun;
     shaded = color*diffuse + vec3(.025,.021,.018)*sun*sun*sun + vec3(1.,.68,.32)*rim*(.084+color.r*.3);
     // 在深色毛发的受光侧加暖色反光，背光面保留黑色。
     float silk = (1. - smoothstep(.017,.088,color.r))*smoothstep(-.2,.92,n.y);
     shaded += vec3(.022,.015,.009)*silk*(.32+.68*sun);
     // 白毛亮部压缩后仍可分辨相邻毛束。
     float white = smoothstep(.055,.24,color.b)*smoothstep(.48,.94,color.b/max(.001,color.r));
     vec3 soft = color * (vec3(.61,.606,.596) + .28*sky + .30*sun)
       + vec3(.043,.043,.046) + vec3(.14,.13,.12)*rim;
     vec3 high = max(soft-.82,vec3(0.));
     soft = min(soft,vec3(.82)) + .18*high/(high+.18);
     shaded = mix(shaded,soft,white);
     vec3 local = position;
     #ifdef CURL
       // 尾根固定，越靠近卷起的上半圈越容易弯。卷回身体一侧的尾尖获得最大位移。
       float bend = smoothstep(.12,.68,local.y) * (1.-.66*smoothstep(.39,.91,local.x));
       local.xy += vec2(-.58,1.) * (curl*bend);
     #endif
     gl_Position = projectionMatrix*modelViewMatrix*vec4(local,1.);
   }`,
    fragmentShader: `
   varying vec3 shaded;
   void main(){
     gl_FragColor=vec4(shaded,1.);
     #include <colorspace_fragment>
   }`,
  })
}

// density 控制尝试生成的毛根数。后面会跳过法线明显朝后或毛长很短的采样点，所以实际毛发数量通常更少。
export function coat(
  parent: T.Object3D,
  { surface, pigment, comb, density, detail = 48, curl }: Fur,
) {
  const mesh = new T.SphereGeometry(1, detail, Math.ceil(detail * 0.68))
  const pos = mesh.attributes.position
  // 保存原始球面上的三维坐标。变形后仍用同一套坐标求毛色和毛流，花纹才能和皮肤一致。
  const uvw = pos.clone()
  const tint = new T.BufferAttribute(new Float32Array(pos.count * 3), 3)
  const mat = material(curl)
  for (let i = 0; i < pos.count; i++) {
    const x = uvw.getX(i),
      y = uvw.getY(i),
      z = uvw.getZ(i)
    const p = surface(x, y, z)
    const c = pigment(x, y, z)
    pos.setXYZ(i, p.x, p.y, p.z)
    tint.setXYZ(i, c.r, c.g, c.b)
  }
  mesh.setAttribute('color', tint)
  mesh.computeVertexNormals()
  parent.add(new T.Mesh(mesh, mat))
  const normal = mesh.attributes.normal
  const indices = mesh.index!.array
  // 三角形两条边的叉积长度等于面积的两倍。采样只比较相对权重，公因子 2 可以直接保留。
  // cdf 依次累加面积，越大的面覆盖的数值区间越宽，分到的毛根越多。
  const cdf = new Float32Array(indices.length / 3)
  let total = 0,
    seed = 17947
  // 固定随机种子让同一个部位每次重建时有相同的毛发分布，方便对比修改前后的效果。
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const a = point(0, 0, 0),
    b = a.clone(),
    c = a.clone()
  for (let i = 0; i < cdf.length; i++) {
    a.fromBufferAttribute(pos, indices[i * 3])
    b.fromBufferAttribute(pos, indices[i * 3 + 1]).sub(a)
    c.fromBufferAttribute(pos, indices[i * 3 + 2]).sub(a)
    cdf[i] = total += b.cross(c).length()
  }
  const hair = new T.BufferGeometry()
  const verts = new Float32Array(density * 9)
  const normals = new Float32Array(verts.length)
  const rgb = new Float32Array(verts.length)
  const p = a.clone(),
    n = a.clone(),
    width = a.clone(),
    q = a.clone()
  let face = 0,
    offset = 0
  for (let i = 0; i < density; i++) {
    // 把总面积分成等份，每份随机取一点。采样值始终递增，所以 face 游标只需向前扫描一次。
    const area = (total * (i + rnd())) / density
    while (face < cdf.length - 1 && cdf[face] < area) face++
    const ia = indices[face * 3],
      ib = indices[face * 3 + 1],
      ic = indices[face * 3 + 2]
    // 三角形靠近顶点的截面更短。对随机数开平方再计算重心权重，可以让采样在面内按面积均匀分布。
    // 用同一组三个权重插值位置、法线和原始坐标，保证这些属性描述同一个毛根。
    const u = Math.sqrt(rnd()),
      v = rnd()
    function interpolate(attr: T.BufferAttribute | T.InterleavedBufferAttribute, vec: T.Vector3) {
      vec.fromBufferAttribute(attr, ia).multiplyScalar(1 - u)
      vec.addScaledVector(b.fromBufferAttribute(attr, ib), u * (1 - v))
      vec.addScaledVector(c.fromBufferAttribute(attr, ic), u * v)
    }
    interpolate(normal, n)
    if (n.z < -0.64) continue
    n.normalize()
    interpolate(uvw, q)
    interpolate(pos, p)
    const dir = comb(q.x, q.y, q.z)
    // 相邻毛根共享连续变化的 tuft 偏移，形成小毛束。再叠加每根毛独立的随机扰动，避免出现整齐的条纹。
    const tuft =
      Math.sin(38 * p.y + 12 * p.x + 3 * Math.sin(p.z * 16)) * Math.cos(32 * p.x - 17 * p.z)
    const layer = rnd()
    // 用同一批毛根分出蓬松底绒和较细的外层长毛，毛束间稍有深浅变化。
    const outer = smooth(layer, 0.63, 1)
    const len = dir.length() * (0.59 + 0.42 * layer + 0.31 * outer + 0.145 * tuft)
    if (len < 0.003) continue
    dir.normalize()
    dir.addScaledVector(n, 0.62 + 0.12 * tuft - 0.76 * dir.dot(n))
    dir.x += 0.23 * tuft
    dir.y += 0.1 * Math.sin(27 * p.x + 22 * p.z - 9 * p.y)
    dir.add(a.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.35)).normalize()
    width.crossVectors(dir, n)
    width.z *= 0.45
    width.normalize().multiplyScalar((0.0039 + 0.0045 * rnd()) * (1 - 0.42 * outer))
    const col = pigment(q.x, q.y, q.z).multiplyScalar(0.62 + 0.52 * rnd() + 0.11 * tuft)
    n.lerp(dir, 0.16 * rnd()).normalize()
    // 毛根两侧各一个顶点，毛尖一个顶点。每个顶点有三维坐标，所以每写一根毛，offset 增加 9。
    a.copy(p).sub(width).toArray(verts, offset)
    a.copy(p)
      .add(width)
      .toArray(verts, offset + 3)
    p.addScaledVector(dir, len).toArray(verts, offset + 6)
    for (let j = 0; j < 9; j += 3) n.toArray(normals, offset + j)
    col.toArray(rgb, offset)
    col.toArray(rgb, offset + 3)
    col.multiplyScalar(1.43 + 0.16 * outer).toArray(rgb, offset + 6)
    offset += 9
  }
  for (const [name, array] of Object.entries({ position: verts, normal: normals, color: rgb })) {
    hair.setAttribute(name, new T.BufferAttribute(array.subarray(0, offset), 3))
  }
  const fur = new T.Mesh(hair, mat)
  parent.add(fur)
  return fur
}
