// 在内存中一次生成整段单声道采样，让音频设备按采样时钟播放。后台窗口的计时器即使降频，音符也不会被拆散。
export const sampleRate = 24000
const notes = {
  mail: [659.25, 987.77],
  task: [783.99, 659.25, 783.99],
}

export function renderTone(kind) {
  // 音高用赫兹表示，采样率是每秒的样本数。把音符间隔乘以采样率就得到下一音在数组里的起点。
  const pitches = notes[kind]
  const spacing = Math.round(0.34 * sampleRate)
  const tail = Math.round(0.78 * sampleRate)
  const samples = new Float32Array(spacing * (pitches.length - 1) + tail)
  for (const [i, pitch] of pitches.entries()) {
    for (let frame = 0; frame < tail; frame++) {
      const t = frame / sampleRate
      const phase = 2 * Math.PI * pitch * t
      // 包络控制声音随时间的强弱。短暂渐入能减轻起音的爆音，指数衰减让余音更像铃声。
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
  // 多个音符的尾音会叠加。按整段的最大绝对振幅归一化，保留一些余量后再交给音量控制。
  const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  return samples.map((value) => value * (0.9 / peak))
}
