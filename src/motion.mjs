// Distances are measured from the eyes in multiples of the canvas size.
// A common divisor keeps distant, nearly horizontal targets near the horizon.
export function gazeTarget(dx, dy) {
  const distance = Math.hypot(0.31, dx, dy)
  return { x: dx / distance, y: dy / distance }
}

export const habits = ['stretch', 'walk', 'yawn', 'scratch']

// The local idle clock is disposable. No missed actions are queued across sleep.
export function idleClock(random = Math.random) {
  let next = 9
  let index = 0
  let last = 0
  let direction = 1
  const duration = 4.8
  return (time, available) => {
    if (!available || time - last > 1) next = time + 9
    last = time
    if (time >= next + duration) {
      next = time + 15 + 12 * random()
      index = (index + 1) % habits.length
      if (!index) direction *= -1
    }
    if (time < next) return
    return { name: habits[index], age: time - next, direction }
  }
}

export function ramp(t, start, end) {
  const v = Math.max(0, Math.min(1, (t - start) / (end - start)))
  return v * v * (3 - 2 * v)
}

// Each pair of diagonal paws moves only during its swing phase.
// Four beats out, a sniff, then four beats back to the same footprint.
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

// Require a reversal on the head. A single pass on the way to a button is not a pat.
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

// A damped pendulum follows the hand. On release the lift drops under gravity,
// followed by a short compression/rebound at the paws.
export function suspension() {
  let angle = 0,
    velocity = 0,
    lift = 0,
    release = 0,
    peak = 0
  return (dt, held, speed) => {
    const target = held ? -Math.tanh(speed / 950) * 0.19 : 0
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
