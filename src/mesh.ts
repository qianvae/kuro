/** 大壮和服装共用的局部坐标、基础形状和资源释放逻辑。 */
import * as T from 'three'

// 子节点使用父节点的局部坐标。把组放到肩关节再把前腿挂到组下，旋转组就能让整条腿绕肩摆动。
export function group(parent: T.Object3D, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  parent.add(g)
  g.position.set(x, y, z)
  return g
}
export function shape(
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
export function oval(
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

// 换装时旧部件会提前离开场景，不能等到窗口关闭才释放它们的 GPU 资源。
export function disposeMeshes(root: T.Object3D) {
  root.traverse((obj) => {
    if (obj instanceof T.InstancedMesh) obj.dispose()
    if (obj instanceof T.Mesh) {
      obj.geometry.dispose()
      obj.material.map?.dispose()
      obj.material.dispose()
    }
  })
}
