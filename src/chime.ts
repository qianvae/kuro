import { renderTone, sampleRate } from './tones.mjs'
import { defaultVolume } from '../desktop/state.mjs'

let playing = false

export async function chime(kind: 'task' | 'mail', volume = defaultVolume) {
  if (playing || volume <= 0) return
  playing = true
  let context: AudioContext | undefined
  try {
    const audio = new AudioContext()
    context = audio
    const samples = renderTone(kind)
    const buffer = audio.createBuffer(1, samples.length, sampleRate)
    buffer.copyToChannel(samples, 0)
    const source = audio.createBufferSource()
    source.buffer = buffer
    const gain = audio.createGain()
    gain.gain.value = volume / 100
    source.connect(gain).connect(audio.destination)
    await audio.resume()
    await new Promise<void>((resolve) => {
      source.onended = () => resolve()
      source.start(audio.currentTime + 0.06)
    })
  } catch (error) {
    console.warn('提示音播放失败', error)
  } finally {
    playing = false
    await context?.close()
  }
}
