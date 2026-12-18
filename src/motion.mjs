/**
 * 不依赖 DOM 或 Three.js 的动作计算。每只狗各自创建计时、手势和摆动函数，闭包保存上一帧的少量状态。
 * idleClock、steps 和 suspension 用秒，strokes 接收浏览器指针事件的毫秒时间戳。
 */
// 以眼睛为原点，距离按画布大小归一化。两个轴共用同一个分母，远处目标仍保留方向，近处的 0.31 项能缓和转头幅度。
export function gazeTarget(dx, dy) {
  const distance = Math.hypot(0.31, dx, dy)
  return { x: dx / distance, y: dy / distance }
}

// 眼睛快速对准目标，脖子经过两段缓动才跟上。目标快速划过时只瞥一眼，
// 朝同一方向移动时才明显转头。按秒拆小步，低帧率下也保留先后关系。
export function gazeMotion() {
  let focusX = 0,
    focusY = 0
  const gaze = { glanceX: 0, glanceY: 0, yaw: 0, pitch: 0 }
  return (dt, x, y, chase, aim, air) => {
    for (let left = dt; left > 0; left -= 1 / 120) {
      const step = Math.min(left, 1 / 120)
      const eyes = 1 - Math.exp(-step * 29)
      const focus = 1 - Math.exp(-step * (10 + 15 * chase))
      const neck = 1 - Math.exp(-step * (6 + 3 * chase))
      gaze.glanceX += (x + aim * chase - gaze.glanceX) * eyes
      gaze.glanceY += (y + (1 - air) * chase - gaze.glanceY) * eyes
      focusX += (x * 0.51 + aim * 0.62 * chase - focusX) * focus
      focusY += (y * 0.285 + (0.325 - 0.201 * air) * chase - focusY) * focus
      gaze.yaw += (focusX - gaze.yaw) * neck
      gaze.pitch += (focusY - gaze.pitch) * neck
    }
    return gaze
  }
}

export const habits = ['stretch', 'walk', 'yawn', 'scratch', 'listen', 'sniff', 'shake']

// 每轮从剩下的动作里随机抽取，跨轮避开上一个动作。只在开始时掷一次骰子，
// 避免每帧切换动作或左右方向。隐藏、交互和长时间停帧都会取消当前动作。
export function idleClock(random = Math.random) {
  let next = 9,
    last = 0,
    direction = 1
  let previous = '',
    current = ''
  let bag = []
  return (time, available) => {
    if (!available || time - last > 1) {
      next = time + 9
      current = ''
    }
    last = time
    if (time < next) return
    if (!current) {
      if (!bag.length) bag = [...habits]
      const choices = bag.filter((name) => name !== previous)
      current = choices[Math.floor(random() * choices.length)]
      bag.splice(bag.indexOf(current), 1)
      previous = current
      direction = random() < 0.5 ? -1 : 1
    }
    const age = time - next
    if (age >= 4.8) {
      current = ''
      next = time + 15 + 12 * random()
      return
    }
    return { name: current, age, direction }
  }
}

// 把指定时间段映射到 0～1，首尾斜率为零，让迈步起止更柔和。
export function ramp(t, start, end) {
  const v = Math.max(0, Math.min(1, (t - start) / (end - start)))
  return v * v * (3 - 2 * v)
}

// 两组对角爪轮流迈步，四拍走出去，停下来闻一闻，再四拍回到原点。身体取两组爪子横向位移的平均值。
export function steps(age, direction) {
  const beats = (start) => 4 * ramp(age, start, start + 1.65)
  const out = beats(0.26)
  const home = beats(2.57)
  const stride = (phase, foot) => ramp(phase, foot, foot + 1) + ramp(phase, foot + 2, foot + 3)
  const feet = [0, 1].map((foot) => {
    const progress = stride(out, foot) - stride(home, foot)
    return {
      x: direction * progress * 0.24,
      lift: 0.144 * Math.abs(Math.sin(Math.PI * progress)),
    }
  })
  return { x: (feet[0].x + feet[1].x) / 2, feet }
}

// 先累计足够的横向位移，再要求往返换向。这样光标单次路过或轻微抖动不会误触摸头。
export function strokes() {
  let start, last, anchor, direction, turns
  return (time, x, inside) => {
    if (!inside || last === undefined || time - last > 550) {
      start = time
      anchor = x
      direction = turns = 0
      last = inside ? time : undefined
      return
    }
    last = time
    const delta = x - anchor
    if (Math.abs(delta) < 0.09) return
    anchor = x
    if (direction && direction !== Math.sign(delta)) turns++
    direction = Math.sign(delta)
    if (turns >= 4 && time - start >= 1550) {
      last = undefined
      return 'belly'
    }
    if (turns) return 'pat'
  }
}

// 用带阻尼的弹簧近似悬挂摆动。拖动速度改变目标角度，负号让身体稍微落后于手，松手后按下落和缓冲两段计算。
export function suspension() {
  let angle = 0,
    velocity = 0,
    lift = 0,
    release = 0,
    peak = 0
  return (dt, held, speed) => {
    const target = held ? -Math.tanh(speed / 950) * 0.19 : 0
    // 把较长帧拆成最长 1/120 秒的子步，避免一次更新过大导致角速度振荡发散。
    for (let remaining = dt; remaining > 0; remaining -= 1 / 120) {
      const step = Math.min(remaining, 1 / 120)
      velocity += ((target - angle) * 155 - velocity * 15) * step
      angle += velocity * step
    }
    if (held) {
      lift += (1 - lift) * (1 - Math.exp(-dt * 14))
      peak = lift
      release = 0
    } else {
      release += dt
      lift = peak * Math.max(0, 1 - (release / 0.16) ** 2)
    }
    const phase = (release - 0.16) / 0.36
    const cushion =
      phase > 0 && phase < 1 ? peak * Math.sin(phase * Math.PI) * (1 - phase) * 1.65 : 0
    return { lift, angle, cushion }
  }
}

// 单击动作只取决于姿势和已经播放的秒数。用平滑的起落段包住摆动，帧率变化时仍会按时落爪、收耳。
// 左右用带符号的权重表示，骨架可以从正负判断是哪一侧，从绝对值取得动作幅度。
export function touchMotion(pose, elapsed) {
  const envelope = (up, hold, end) => ramp(elapsed, 0, up) * (1 - ramp(elapsed, hold, end))
  const side = (left, right) => (pose === left ? -1 : pose === right ? 1 : 0)
  const ear = side('ear-left', 'ear-right') * envelope(0.21, 0.91, 1.43)
  const paw = side('paw-left', 'paw-right') * envelope(0.37, 1.31, 1.85)
  const wag = pose === 'wag' ? envelope(0.32, 1.34, 2) : 0
  // 打喷嚏先抬头吸气，再快速点头。回到原位用更长的时间，避免鼻子突然停住。
  const inhale = pose === 'sneeze' ? envelope(0.36, 0.43, 0.6) : 0
  const achoo = pose === 'sneeze' ? ramp(elapsed, 0.43, 0.59) * (1 - ramp(elapsed, 0.66, 1.1)) : 0
  return { ear, paw, wag, inhale, achoo }
}
