import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gazeTarget, habits, idleClock, steps, strokes } from '../src/motion.mjs'

test('gaze stays bounded, preserves direction on distant displays and centers at the eyes', () => {
  assert.deepEqual(gazeTarget(0, 0), { x: 0, y: 0 })
  const { x, y } = gazeTarget(-20, 1)
  assert.ok(x < -0.99 && y > 0 && y < 0.05)
  assert.ok(Math.hypot(x, y) < 1)
  assert.ok(gazeTarget(0.3, -0.1).y < 0)
})

test('idle gestures pause, resume after a delay and never replay after sleep', () => {
  const tick = idleClock(() => 0)
  const seen = []
  for (let t = 0; t < 85; t += 0.5) {
    const action = tick(t, true)
    if (action && seen.at(-1) !== action.name) seen.push(action.name)
  }
  assert.deepEqual(seen, habits)
  assert.equal(tick(85, false), undefined)
  assert.equal(tick(85.5, true), undefined)
  assert.equal(tick(205, true), undefined)
  for (let t = 206; t < 214; t++) assert.equal(tick(t, true), undefined)
  assert.equal(tick(214, true).direction, -1)
})

test('short walks stay within the canvas, plant one diagonal and end at home', () => {
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 480; i++) {
      const { x, feet } = steps(i / 100, dir)
      assert.ok(x * dir >= 0 && x * dir <= 0.48)
      assert.ok(Math.min(...feet.map((f) => f.lift)) < 1e-6)
    }
    assert.equal(steps(2.25, dir).x, dir * 0.48)
    assert.equal(Math.abs(steps(4.8, dir).x), 0)
  }
})

test('a pass, jitter, a pause and leaving the head do not count as strokes', () => {
  const move = strokes()
  for (const [t, x, on] of [
    [0, 0, true],
    [50, 0.12, true],
    [100, 0.27, true],
    [200, 0.24, true],
    [900, 0.04, true],
    [920, 0.25, false],
    [950, 0.12, true],
    [990, 0.27, true],
  ]) {
    assert.equal(move(t, x, on), undefined)
  }
  assert.equal(move(1150, 0.1, true), 'pat')
})

test('repeated strokes unlock a single belly rub before resetting', () => {
  const move = strokes()
  const effects = Array.from({ length: 7 }, (_, i) => move(i * 320, i % 2 ? 0.2 : 0, true))
  assert.deepEqual(effects, [undefined, undefined, 'pat', 'pat', 'pat', 'belly', undefined])
})
