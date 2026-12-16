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
  // The length of the comb vector controls how long the hair grows.
  comb: (x: number, y: number, z: number) => T.Vector3
  density: number
  detail?: number
}

// Soft diffuse scattering with a warm backlight. Both the skin and the
// strands use the same normal field so the groom doesn't glitter as it moves.
function material() {
  return new T.ShaderMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    vertexShader: `
   varying vec3 shaded;
   void main(){
     vec3 n = normalize(normalMatrix*normal);
     float sun = max(0., dot(n,normalize(vec3(-.46,.88,.46))));
     float sky = n.y*.5+.5;
     float rim = pow(1.0-clamp(abs(n.z),0.,1.),2.4)*max(.0,dot(n,normalize(vec3(.86,.56,.12))));
     vec3 diffuse = vec3(.48,.407,.345)+vec3(.31,.36,.48)*sky+vec3(.60,.52,.44)*sun;
     shaded = color*diffuse + vec3(.025,.021,.018)*sun*sun*sun + vec3(1.,.68,.32)*rim*(.084+color.r*.3);
     // White fur scatters more sky light. Roll off the highlights so that
     // neighbouring fibres remain distinct even on the sunlit muzzle.
     float white = smoothstep(.055,.24,color.b)*smoothstep(.48,.94,color.b/max(.001,color.r));
     vec3 soft = color * (vec3(.61,.606,.596) + .28*sky + .30*sun)
       + vec3(.043,.043,.046) + vec3(.14,.13,.12)*rim;
     vec3 high = max(soft-.82,vec3(0.));
     soft = min(soft,vec3(.82)) + .18*high/(high+.18);
     shaded = mix(shaded,soft,white);
     gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
    fragmentShader: `
   varying vec3 shaded;
   void main(){
     gl_FragColor=vec4(shaded,1.);
     #include <colorspace_fragment>
   }`,
  })
}

// Sample the deformed surface by area so ears, neck and toes can share a groom.
// All the fibres live in a static vertex buffer, never rebuilt on animation frames.
export function coat(parent: T.Object3D, { surface, pigment, comb, density, detail = 48 }: Fur) {
  const mesh = new T.SphereGeometry(1, detail, Math.ceil(detail * 0.68))
  const pos = mesh.attributes.position
  const uvw = pos.clone()
  const tint = new T.BufferAttribute(new Float32Array(pos.count * 3), 3)
  const mat = material()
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
  const cdf = new Float32Array(indices.length / 3)
  let total = 0,
    seed = 17947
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
    const area = (total * (i + rnd())) / density
    while (face < cdf.length - 1 && cdf[face] < area) face++
    const ia = indices[face * 3],
      ib = indices[face * 3 + 1],
      ic = indices[face * 3 + 2]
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
    // Neighbouring hairs bend together in small tufts. Fine outer hairs
    // extend past the fuller undercoat without adding another draw call.
    const tuft =
      Math.sin(38 * p.y + 12 * p.x + 3 * Math.sin(p.z * 16)) * Math.cos(32 * p.x - 17 * p.z)
    const layer = rnd()
    const outer = smooth(layer, 0.74, 1)
    const len = dir.length() * (0.54 + 0.48 * layer + 0.23 * outer + 0.11 * tuft)
    if (len < 0.003) continue
    dir.normalize()
    dir.addScaledVector(n, 0.51 + 0.09 * tuft - 0.76 * dir.dot(n))
    dir.x += 0.17 * tuft
    dir.y += 0.1 * Math.sin(27 * p.x + 22 * p.z - 9 * p.y)
    dir.add(a.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.35)).normalize()
    width.crossVectors(dir, n)
    width.z *= 0.45
    width.normalize().multiplyScalar((0.003 + 0.0045 * rnd()) * (1 - 0.32 * outer))
    const col = pigment(q.x, q.y, q.z).multiplyScalar(0.64 + 0.54 * rnd() + 0.072 * tuft)
    n.lerp(dir, 0.16 * rnd()).normalize()
    a.copy(p).sub(width).toArray(verts, offset)
    a.copy(p)
      .add(width)
      .toArray(verts, offset + 3)
    p.addScaledVector(dir, len).toArray(verts, offset + 6)
    for (let j = 0; j < 9; j += 3) n.toArray(normals, offset + j)
    col.toArray(rgb, offset)
    col.toArray(rgb, offset + 3)
    col.multiplyScalar(1.36 + 0.08 * outer).toArray(rgb, offset + 6)
    offset += 9
  }
  for (const [name, array] of Object.entries({ position: verts, normal: normals, color: rgb })) {
    hair.setAttribute(name, new T.BufferAttribute(array.subarray(0, offset), 3))
  }
  parent.add(new T.Mesh(hair, mat))
}
