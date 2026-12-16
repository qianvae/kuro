import assert from 'node:assert/strict'
import test from 'node:test'
import { initial, snapshot, update, defaultVolume } from '../desktop/state.mjs'
import { renderTone, sampleRate } from '../src/tones.mjs'

test('提示音量独立保存，开关和安静模式保留选定的音量', () => {
  const set = (value) => update(initial(), { type: 'volume', value })
  const adjusted = set(60)
  assert.equal(initial().volume, 75)
  assert.equal(snapshot(update(adjusted, { type: 'sound', value: false })).volume, 60)
  assert.equal(snapshot(update(adjusted, { type: 'quiet', value: true })).volume, 60)
  assert.equal(set(200).volume, 100)
  assert.equal(set(-1).volume, 5)
  assert.equal(set(NaN).volume, defaultVolume)
})

test('两种铃声有稳定的音量和足够的余量，首尾平滑', () => {
  for (const [kind, notes] of [
    ['mail', 2],
    ['task', 3],
  ]) {
    const samples = renderTone(kind)
    assert.ok(samples.length >= sampleRate)
    const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0)
    assert.ok(peak >= 0.85 && peak < 0.95)
    assert.equal(samples[0], 0)
    assert.ok(Math.abs(samples.at(-1)) < 0.001)
    for (let i = 0; i < notes; i++) {
      const part = samples.slice(
        Math.round(i * 0.34 * sampleRate),
        Math.round((i * 0.34 + 0.2) * sampleRate),
      )
      const rms = Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length)
      assert.ok((rms * defaultVolume) / 100 > 0.2)
    }
  }
})
