/**
 * React 和 Three.js 的交界处。React 管按钮、姿势和提示图标，Three.js 在 canvas 上连续绘制。
 * 组件挂载时建场景，帧循环读取最新输入，卸载时释放资源。要找狗的形状或关节角度，继续看 shiba.ts。
 */
import { useEffect, useRef, useState } from 'react'
import * as T from 'three'
import { disposeMeshes } from './mesh'
import { outfitFor } from './wardrobe'
import { makeShiba, type Pose } from './shiba'
import portrait from '../art/kuro.png'
import { gazeTarget, idleClock, ramp, strokes } from './motion.mjs'
import { api, useKuro } from './store'
import { petName } from '../desktop/state.mjs'
import { movedBeyondTap, type Reaction, type touchMap } from './touch'

// 两个窗口的姿势和尺寸可能不同。以画布为键，只读取用户实际看到的那一帧。
const touches = new WeakMap<HTMLCanvasElement, ReturnType<typeof touchMap>>()
// 指针坐标和 DOM 边界都是 CSS 像素。用同一套换算处理缩放后的桌宠、小窝和高分屏。
export function pickPart(element: Element, event: { clientX: number; clientY: number }) {
  const box = element.getBoundingClientRect()
  const x = (event.clientX - box.left) / box.width - 0.5
  const y = (event.clientY - box.top) / box.height
  const canvas = element.querySelector('canvas')
  let part = canvas ? touches.get(canvas)?.hit(x, y) : undefined
  // 3D 部位之外的可操作区域。睡姿、翻身、玩球和道具沿用各自的点击行为，静态头像也能摸头。
  const pose = element.classList
  if (
    !part &&
    ((!canvas && Math.abs(x) < 0.26 && y > 0.05 && y < 0.9) ||
      (pose.contains('sleep') && Math.abs(x + 0.08) < 0.28 && y > 0.32 && y < 0.91) ||
      (pose.contains('belly') && Math.abs(x) < 0.42 && y > 0.49 && y < 0.94) ||
      (pose.contains('play') && Math.abs(x) < 0.428 && y > 0.23 && y < 0.956) ||
      ((pose.contains('jobs') || pose.contains('news')) &&
        Math.abs(x) < 0.21 &&
        y > 0.43 &&
        y < 0.68))
  )
    part = 'pat'
  return { x, part }
}

// 狗会自己走动，用户也可能把鼠标停在原地。每帧投影后用最近的位置复查，
// 防止狗离开光标以后透明窗口还拦着点击。只有命中状态改变时才通知主进程。
function useClickThrough(floating: boolean) {
  const button = useRef<HTMLButtonElement>(null)
  const refresh = useRef<(() => void) | undefined>(undefined)
  useEffect(() => {
    if (!floating) return
    let cursor: { clientX: number; clientY: number } | undefined
    let inside = false
    function check() {
      const hit = !!(
        cursor &&
        button.current &&
        (document.elementFromPoint(cursor.clientX, cursor.clientY)?.closest('aside') ||
          pickPart(button.current, cursor).part)
      )
      if (inside === hit) return
      inside = hit
      api?.hit(hit)
    }
    function move(e: MouseEvent) {
      cursor = { clientX: e.clientX, clientY: e.clientY }
      check()
    }
    function leave() {
      cursor = undefined
      check()
    }
    refresh.current = () => {
      if (cursor) check()
    }
    window.addEventListener('mousemove', move)
    document.addEventListener('mouseleave', leave)
    return () => {
      refresh.current = undefined
      window.removeEventListener('mousemove', move)
      document.removeEventListener('mouseleave', leave)
    }
  }, [floating])
  return { button, refresh }
}

function isHead(part?: Reaction) {
  return part === 'pat' || part === 'sneeze' || part === 'ear-left' || part === 'ear-right'
}

export function Puppy({
  pose,
  onTouch,
  replay,
  onStroke,
  floating = false,
  since,
}: {
  pose: Pose
  onTouch: (part: Reaction) => void
  replay: number
  onStroke: (pose: 'pat' | 'belly') => void
  floating?: boolean
  since?: number
}) {
  const { button, refresh } = useClickThrough(floating)
  const stroke = useRef(strokes())
  const pressed = useRef<{
    screenX: number
    screenY: number
    part?: Reaction
  } | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [unsupported, setUnsupported] = useState(false)
  const preferences = useKuro()
  const {
    quiet,
    mail = [],
    readMail = [],
    codexWork,
    naturalRest,
    alerts,
    morningUntil,
  } = preferences
  // 工作状态只接管闲置姿势。抱抱、拖动、睡觉等动作结束后，自动恢复当前任务对应的道具。
  if (pose === 'idle' && !quiet && !alerts.length && !morningUntil) {
    if (codexWork === 'running') pose = 'typing'
    // 只覆盖空闲画面，送信、提醒和用户主动交互仍能抢先播放。
    else if (naturalRest) pose = naturalRest
  }
  const autoDress = useRef(preferences)
  autoDress.current = preferences
  const unread = useRef(false)
  unread.current = mail.some((letter) => !readMail.includes(letter.id))
  const peaceful = useRef(quiet)
  peaceful.current = quiet
  // 绘制循环只创建一次。用 ref 把新姿势传给已有闭包，避免每次摸头都重建模型和毛发。
  const state = useRef(pose)
  state.current = pose
  // 连续点同一部位，pose 字符串没有变化。点击序号让下一帧从头播放这一次动作。
  const sequence = useRef(replay)
  sequence.current = replay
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
    const { animate, touches: map, dress } = makeShiba(scene)
    touches.set(el, map)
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
      lastReplay = sequence.current,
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
      // 停下后先注视片刻，再渐渐收回视线。距离太远的光标不会让头一直扭向一侧。
      const interest = 1 - ramp(now - moved, 1250, 2000)
      const active = interest > 0
      if (previous !== current || lastReplay !== sequence.current) {
        lastReplay = sequence.current
        previous = current
        start = now
      }
      const idle = habit(now / 1000, !document.hidden && current === 'idle' && !peaceful.current)
      if (!document.hidden) {
        const elapsed =
          current === 'play' && began.current
            ? Math.max(0, Date.now() - began.current)
            : now - start
        // 以本地日历为准，跨夜唤醒和重新显示窗口时，第一帧就能穿对衣服。
        const outfit = outfitFor(new Date(), autoDress.current)
        if (dress(outfit)) el.dataset.outfit = outfit?.name ?? '红项圈'
        animate(
          now / 1000,
          current,
          x * interest,
          y * interest,
          elapsed / 1000,
          idle,
          now - sample < 95 ? speed : 0,
          unread.current,
          outfit?.name === '海盐冰沙衫',
        )
        renderer.render(scene, camera)
        map.project(
          camera,
          !!outfit &&
            ['beret', 'rain', 'pom', 'cap', 'deer', 'lucky', 'party'].includes(outfit.hat),
        )
        refresh.current?.()
      }
      // 交互和过渡期更频繁地绘制，静止、睡觉和隐藏时降低频率。实际帧间隔还包含绘制时间，动作进度仍按时间计算。
      timer = window.setTimeout(
        draw,
        document.hidden
          ? 500
          : current === 'question'
            ? 66
            : current === 'typing'
              ? 46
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
      touches.delete(el)
      clearTimeout(timer)
      window.removeEventListener('pointerdown', hand)
      window.removeEventListener('pointermove', hand)
      unsubscribe?.()
      observer.disconnect()
      window.removeEventListener('pointermove', track)
      // React 卸载 DOM 后，WebGL 的纹理、几何体和材质仍需显式释放。来回切换小窝页面时会多次经过这里。
      disposeMeshes(scene)
      renderer.dispose()
    }
  }, [])
  return (
    <button
      ref={button}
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
      onPointerDown={(e) => {
        if (floating || !e.isPrimary || e.button !== 0) return
        const { screenX, screenY } = e
        pressed.current = { screenX, screenY, part: pickPart(e.currentTarget, e).part }
      }}
      onPointerCancel={() => {
        pressed.current = null
      }}
      onPointerMove={(e) => {
        // 同一按钮内拖动后松开也会产生 click。只要中途越过阈值，即使移回原点也要取消这次点击。
        if (pressed.current && movedBeyondTap(pressed.current, e)) pressed.current = null
        const { x, part } = pickPart(e.currentTarget, e)
        const available =
          !quiet && !e.buttons && ['idle', 'typing', 'question', 'pat'].includes(pose)
        const response = stroke.current(e.timeStamp, x, available && isHead(part))
        if (response) onStroke(response)
      }}
      onPointerLeave={(e) => {
        pressed.current = null
        stroke.current(e.timeStamp, 0, false)
      }}
      onClick={
        floating
          ? undefined
          : (e) => {
              // 键盘激活没有指针坐标，沿用摸头。睡觉和玩球时点击仍交给上层处理。
              const press = pressed.current
              pressed.current = null
              if (!e.detail) return onTouch('pat')
              if (!press || movedBeyondTap(press, e)) return
              if (press.part) onTouch(press.part)
            }
      }
    >
      {unsupported ? <img src={portrait} alt={petName} /> : <canvas ref={canvas} />}
      {['pat', 'belly', 'hug', 'cheer'].includes(pose) && (
        <span className="hearts" aria-hidden>
          ♥
        </span>
      )}
      {pose === 'commit' && (
        <span className="commit-stars" aria-hidden>
          ✦<i>★</i>✦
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
