/**
 * 提示音播放层。store.ts 决定何时响，tones.mjs 提供波形，这里只管 Web Audio 的生命周期。
 */
import { renderTone, sampleRate } from './tones.mjs'
import { defaultVolume } from '../desktop/state.mjs'

let playing = false

export async function chime(kind: 'task' | 'mail', volume = defaultVolume) {
  // 一个提示音尚未结束时忽略新的播放请求，避免重叠。finally 释放音频上下文并重置标志，播放失败也能恢复。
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
    // 只调整这条音频链的增益，保留用户的系统音量设置。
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
