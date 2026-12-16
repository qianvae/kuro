import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gazeTarget } from '../src/motion.mjs'

test('gaze stays bounded, preserves direction on distant displays and centers at the eyes', () => {
  assert.deepEqual(gazeTarget(0, 0), { x: 0, y: 0 })
  const { x, y } = gazeTarget(-20, 1)
  assert.ok(x < -0.99 && y > 0 && y < 0.05)
  assert.ok(Math.hypot(x, y) < 1)
  assert.ok(gazeTarget(0.3, -0.1).y < 0)
})
