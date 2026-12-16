/**
 * React 和 Three.js 的交界处。React 管按钮、姿势和提示图标，Three.js 在 canvas 上连续绘制。
 * 组件挂载时建场景，帧循环读取最新输入，卸载时释放资源。要找狗的形状或关节角度，继续看 shiba.ts。
 */
import { useEffect, useRef, useState } from 'react'
import * as T from 'three'
import { makeShiba, type Pose } from './shiba'
import portrait from '../art/kuro.png'
import { gazeTarget, idleClock, strokes } from './motion.mjs'
import { useKuro } from './store'
import { petName } from '../desktop/state.mjs'

// 小窝和桌宠各有画布。按画布保存最近一帧的头部投影坐标，WeakMap 不会单独阻止已卸载的画布被回收。
const centers = new WeakMap<HTMLCanvasElement, T.Vector3>()

// dx 以画布水平中心为零，dy 从顶部向下增加。投影坐标范围为 -1 到 1，Y 轴向上，因此先换算再用椭圆和耳朵区域测试。
export function nearHead(el: HTMLCanvasElement | null, dx: number, dy: number) {
  const center = el && centers.get(el)
  if (!center) return Math.abs(dx) < 0.26 && dy > 0.05 && dy < 0.55
  const x = dx - center.x / 2
  const y = dy - (1 - center.y) / 2
  return Math.hypot(x / 0.27, y / 0.23) < 1 || (Math.abs(x) < 0.21 && y > -0.32 && y < -0.1)
}

export function Puppy({
  pose,
  onPat,
  onStroke,
  floating = false,
  since,
}: {
  pose: Pose
  onPat: () => void
  onStroke: (pose: 'pat' | 'belly') => void
  floating?: boolean
  since?: number
}) {
  const stroke = useRef(strokes())
  const canvas = useRef<HTMLCanvasElement>(null)
  const [unsupported, setUnsupported] = useState(false)
  const { quiet, mail = [], readMail = [] } = useKuro()
  const unread = useRef(false)
  unread.current = mail.some((letter) => !readMail.includes(letter.id))
  const peaceful = useRef(quiet)
  peaceful.current = quiet
  // 绘制循环只创建一次。用 ref 把新姿势传给已有闭包，避免每次摸头都重建模型和毛发。
  const state = useRef(pose)
  state.current = pose
  const began = useRef(since)
  began.current = since
  useEffect(() => {
    const el = canvas.current!
    let renderer: T.WebGLRenderer
    try {
      renderer = new T.WebGLRenderer({ canvas: el, alpha: true, antialias: true })
    } catch {
      setUnsupported(true)
      return
    }
    const scene = new T.Scene()
    // 正交相机使同尺寸物体不会因远近产生透视缩放。取景范围是正方形，CSS 里的画布也要保持正方形。
    const camera = new T.OrthographicCamera(-1.875, 1.875, 1.875, -1.875, 0.1, 60)
    camera.position.set(0, 2.58, 12)
    camera.lookAt(0, 1.525, 0)
    scene.add(new T.HemisphereLight(0xfff6eb, 0xffdcc6, 1.63))
    function lamp(color: number, intensity: number, x: number, y: number, z: number) {
      const light = new T.DirectionalLight(color, intensity)
      light.position.set(x, y, z)
      scene.add(light)
    }
    lamp(0xfff4e7, 2.02, -4, 6, 4)
    lamp(0xffe1aa, 3.2, 3, 4, -3)
    lamp(0xe6efff, 0.6, 4, 2, 3)
    const animate = makeShiba(scene)
    // CSS 尺寸决定桌面占用面积，像素比决定实际渲染像素数。上限设为 2，以控制高分屏上的 GPU 开销。
    function resize() {
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
      renderer.setSize(el.clientWidth, el.clientHeight, false)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    let timer = 0,
      x = 0,
      y = 0,
      moved = -Infinity,
      start = 0,
      previous: Pose = 'idle'
    function look(dx: number, dy: number) {
      if (peaceful.current || state.current !== 'idle' || document.hidden) return
      const target = gazeTarget(dx, dy)
      x = target.x
      y = target.y
      moved = performance.now()
    }
    function track(e: PointerEvent) {
      const box = el.getBoundingClientRect()
      if (box.width && box.height)
        look((e.clientX - box.left) / box.width - 0.5, (e.clientY - box.top) / box.height - 0.36)
    }
    let previousX = 0,
      sample = -Infinity,
      speed = 0
    // 拖动时窗口本身也在移动，所以用屏幕坐标算手速。事件间隔用毫秒表示，乘 1000 换算成每秒的位移。
    function hand(e: PointerEvent) {
      if (!e.isPrimary || !(e.buttons & 1)) return
      const dt = e.timeStamp - sample
      speed =
        e.type === 'pointerdown' || dt > 120
          ? 0
          : ((e.screenX - previousX) * 1000) / Math.max(4, dt)
      previousX = e.screenX
      sample = e.timeStamp
    }
    const habit = idleClock()
    // performance.now() 是本页面的单调时钟，适合测帧间隔。玩球要跨窗口同步，改用两边都能理解的 Date.now() 和 since。
    const draw = () => {
      const now = performance.now()
      const current = state.current
      if (current !== 'idle' || peaceful.current) moved = -Infinity
      const active = now - moved < 1800
      if (previous !== current) {
        previous = current
        start = now
      }
      const idle = habit(now / 1000, !document.hidden && current === 'idle' && !peaceful.current)
      if (!document.hidden) {
        const elapsed =
          current === 'play' && began.current
            ? Math.max(0, Date.now() - began.current)
            : now - start
        const center = animate(
          now / 1000,
          current,
          active ? x : 0,
          active ? y : 0,
          elapsed / 1000,
          idle,
          now - sample < 95 ? speed : 0,
          unread.current,
        )
        renderer.render(scene, camera)
        // 渲染时相机矩阵已经更新。把头部的世界坐标投影到画布，让狗走动、趴下后也能摸到正确的位置。
        centers.set(el, center.project(camera))
      }
      // 交互和过渡期更频繁地绘制，静止、睡觉和隐藏时降低频率。实际帧间隔还包含绘制时间，动作进度仍按时间计算。
      timer = window.setTimeout(
        draw,
        document.hidden
          ? 500
          : (start > 0 && now - start < 1600) ||
              idle ||
              active ||
              (current !== 'idle' && current !== 'sleep')
            ? 33
            : current === 'sleep'
              ? 120
              : 72,
      )
    }
    if (floating) {
      window.addEventListener('pointerdown', hand)
      window.addEventListener('pointermove', hand)
    }
    // 悬浮桌宠从主进程拿跨窗口鼠标位置。小窝和网页预览只监听当前页面的指针事件，避免两个来源互相覆盖。
    const unsubscribe = floating ? window.kuro?.onGaze(look) : undefined
    if (!unsubscribe) window.addEventListener('pointermove', track)
    draw()
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerdown', hand)
      window.removeEventListener('pointermove', hand)
      unsubscribe?.()
      observer.disconnect()
      window.removeEventListener('pointermove', track)
      // React 卸载 DOM 后，WebGL 的纹理、几何体和材质仍需显式释放。来回切换小窝页面时会多次经过这里。
      scene.traverse((obj) => {
        if (obj instanceof T.Mesh) {
          obj.geometry.dispose()
          obj.material.map?.dispose()
          obj.material.dispose()
        }
      })
      renderer.dispose()
    }
  }, [])
  return (
    <button
      className={'puppy ' + pose}
      data-unread={unread.current || undefined}
      aria-label={
        pose === 'jobs'
          ? '接收天津招聘周报'
          : pose === 'news'
            ? '接收技术资讯日报'
            : pose === 'play'
              ? '再抛一次'
              : pose === 'sleep'
                ? '叫醒' + petName
                : '摸摸' + petName
      }
      onPointerMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect()
        const x = (e.clientX - box.left) / box.width - 0.5
        const y = (e.clientY - box.top) / box.height
        const available = !quiet && !e.buttons && (pose === 'idle' || pose === 'pat')
        const response = stroke.current(e.timeStamp, x, available && nearHead(canvas.current, x, y))
        if (response) onStroke(response)
      }}
      onPointerLeave={(e) => stroke.current(e.timeStamp, 0, false)}
      onClick={floating ? undefined : onPat}
    >
      {unsupported ? <img src={portrait} alt={petName} /> : <canvas ref={canvas} />}
      {['pat', 'belly', 'hug', 'cheer'].includes(pose) && (
        <span className="hearts" aria-hidden>
          ♥
        </span>
      )}
      {pose === 'sleep' && (
        <span className="zzz" aria-hidden>
          <i>Z</i>
          <i>Z</i>
          <i>Z</i>
        </span>
      )}
    </button>
  )
}
