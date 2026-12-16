// Render a full cue before playback so that background tab timing cannot split its notes.
export const sampleRate = 24000
const notes = {
  mail: [659.25, 987.77],
  task: [783.99, 659.25, 783.99],
}

export function renderTone(kind) {
  const pitches = notes[kind]
  const spacing = Math.round(0.34 * sampleRate)
  const tail = Math.round(0.78 * sampleRate)
  const samples = new Float32Array(spacing * (pitches.length - 1) + tail)
  for (const [i, pitch] of pitches.entries()) {
    for (let frame = 0; frame < tail; frame++) {
      const t = frame / sampleRate
      const phase = 2 * Math.PI * pitch * t
      // A short soft attack, a sustained body, then a smooth fade into the next note.
      const envelope =
        Math.min(1, t / 0.016) *
        Math.exp(-4.8 * Math.max(0, t - 0.09)) *
        Math.min(1, (tail - frame) / (0.08 * sampleRate))
      const bell =
        Math.sin(phase) +
        Math.exp(-6 * t) * (0.28 * Math.sin(2 * phase) + 0.13 * Math.sin(3 * phase))
      samples[i * spacing + frame] += envelope * bell
    }
  }
  const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  return samples.map((value) => value * (0.9 / peak))
}
