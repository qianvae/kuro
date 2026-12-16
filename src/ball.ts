/**
 * 玩球动画分两层。trajectory 根据经过的秒数计算轨迹和击球时机，makeBall 把这些值应用到球和影子。
 * shiba.ts 再读取同一份结果控制目光和前爪，这样爪子和球不会各跑一套计时器。
 */
import * as T from 'three'
import { smooth, gauss as g } from './coat'

const radius = 0.267
const drop = 0.56
const beat = 1.46
const gravity = 10.7
const flight = 0.714

// 先下落，再按 beat 分段。pass 的奇偶决定哪侧击球，time 表示本轮已过多久。
export function trajectory(seconds: number) {
  const elapsed = Math.max(0, seconds - drop)
  const pass = Math.floor(elapsed / beat)
  const time = elapsed - pass * beat
  const side = pass % 2 === 0 ? 1 : -1
  const reach = 0.637
  const next = beat - time
  const offset = seconds - drop
  const arriving = offset < 0
  const t = time / beat
  const x = arriving ? reach - offset * 1.35 : side * reach * (1 - 2 * (1.64 * t - 0.64 * t * t))
  let air = 0
  if (arriving) air = (gravity * (drop * drop - seconds * seconds)) / 2
  else {
    let local = time
    // 每次弹起都用一段两端高度为零的抛物线。触地后缩短下一段飞行时间，最高点也随之降低。
    let span = flight * (1 + 0.074 * Math.sin(pass * 2.13))
    for (let i = 0; i < 3; i++) {
      if (local < span) {
        air = (gravity * local * (span - local)) / 2
        break
      }
      local -= span
      span *= 0.51
    }
  }
  const touch = 1 - smooth(air, 0, 0.086)
  const squash = touch * (arriving ? 0 : g(time, 0.087) + 0.45 * g(time - flight, 0.065))
  // 以触球为零时刻，分别在之前、当下、之后取三个平滑峰值，对应抬爪、击球和收爪。
  const impulse = (s: number) => {
    const phase = s === side ? (offset < 0 ? offset : time) : -next
    return {
      raise: g(phase + 0.203, 0.213),
      tap: g(phase - 0.018, 0.178),
      recoil: g(phase - 0.224, 0.206),
    }
  }
  return { x, air, squash, side, impulse }
}

export function makeBall(scene: T.Scene) {
  const ball = new T.Group()
  scene.add(ball)
  const sphere = new T.Mesh(
    new T.SphereGeometry(radius, 52, 36),
    new T.ShaderMaterial({
      vertexShader: `
     varying vec3 p;
     varying vec3 n;
     void main(){
       p=normal;
       n=normalMatrix*normal;
       gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
     }`,
      fragmentShader: `
     varying vec3 p;
     varying vec3 n;
     void main(){
       vec3 N=normalize(n);
       float stripe=abs(p.y+.23*(p.x*p.x-p.z*p.z));
       float aa=max(fwidth(stripe),.006);
       vec3 color=mix(vec3(.011,.43,.457),vec3(1.,.91,.705),smoothstep(.383-aa,.383+aa,stripe));
       color=mix(color,vec3(1.,.42,.028),smoothstep(.538-aa,.538+aa,stripe));
       float sun=max(0.,dot(N,normalize(vec3(-.5,.85,.61))));
       float spec=pow(max(0.,dot(N,normalize(vec3(-.26,.436,.89)))),26.);
       float rim=pow(1.-max(0.,N.z),2.)*max(N.y,0.);
       gl_FragColor=vec4(color*(.52+.16*N.y+.54*sun)+vec3(.28*spec+.22*rim),1.);
       #include <colorspace_fragment>
     }`,
    }),
  )
  ball.add(sphere)
  const shade = new T.Mesh(
    new T.PlaneGeometry(0.98, 0.232),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { strength: { value: 0 } },
      vertexShader:
        'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:
        'varying vec2 v;uniform float strength;void main(){vec2 d=v-.5;gl_FragColor=vec4(.1,.051,.03,strength*pow(max(0.,1.-4.*dot(d,d)),2.3));}',
    }),
  )
  scene.add(shade)
  return (seconds: number, visibility: number) => {
    const track = trajectory(seconds)
    const { x, air, squash } = track
    const size = visibility * smooth(seconds, 0, 0.14)
    shade.visible = ball.visible = size > 0.005
    ball.scale.set(1 + 0.092 * squash, 1 - 0.128 * squash, 1).multiplyScalar(size)
    ball.position.set(x, air + radius * ball.scale.y, 1.137)
    sphere.rotation.set(0.332, 0.68, -x / radius, 'ZXY')
    // 球离地越远，阴影扩散得越开、颜色越淡。即便正交投影没有透视，也能看出弹跳高度。
    const blur = 1 + 0.382 * air
    shade.scale.set(blur, blur, 1)
    shade.position.set(x, -0.01, 1.115)
    shade.material.uniforms.strength.value = (size * 0.63) / (1 + air * 3.8)
    return track
  }
}
