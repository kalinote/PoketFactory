import { ui } from '@/ui/state'

// ===== Audio Engine (Web Audio API) =====
let audioCtx: AudioContext | null = null

export function ensureAudio() {
  if (ui.muted) return null
  if (!audioCtx) {
    const AC =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    try {
      audioCtx = new AC()
    } catch {
      // Browsers may deny audio contexts even after a user gesture.
      return null
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {})
  }
  return audioCtx
}

function playTone(
  freq: number,
  duration: number,
  type: OscillatorType = 'sine',
  gainVal = 0.06,
  slideTo: number | null = null,
) {
  const ctx = ensureAudio()
  if (!ctx) return
  const now = ctx.currentTime
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, now)
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration)
  gain.gain.setValueAtTime(gainVal, now)
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + duration)
}

export function sfxPlace() {
  playTone(320, 0.06, 'triangle', 0.07, 460)
}

export function sfxRotate() {
  playTone(520, 0.05, 'sine', 0.05, 620)
}

export function sfxDemolish() {
  playTone(220, 0.08, 'sawtooth', 0.05, 110)
}

let lastCoin = -Infinity
export function sfxCoin() {
  if (ui.muted || !audioCtx || audioCtx.currentTime - lastCoin < 0.11) return
  lastCoin = audioCtx.currentTime
  playTone(740, 0.07, 'sine', 0.04, 1080)
}

export function sfxOrder() {
  playTone(523.25, 0.12, 'triangle', 0.08)
  setTimeout(() => playTone(659.25, 0.12, 'triangle', 0.08), 90)
  setTimeout(() => playTone(783.99, 0.22, 'triangle', 0.09), 180)
}

// Dense factories may finish dozens of jobs in the same frame. Keep the
// closest work audible without drowning out placement, orders or coin cues.
const voices = {
  miner: [173, 82, 0.065],
  assembler: [462, 700, 0.085],
  caster: [298, 147, 0.13],
  chamber: [97, 270, 0.16],
} as const
let lastProduction = -Infinity
export function sfxProduction(station: keyof typeof voices) {
  if (ui.muted || !audioCtx || audioCtx.state !== 'running' || document.hidden) return
  const now = audioCtx.currentTime
  if (now - lastProduction < 0.28) return
  lastProduction = now
  const [start, end, duration] = voices[station]
  playTone(start, duration, 'triangle', 0.027, end)
  playTone(start * 2.5, duration * 0.55, 'sine', 0.009, end * 2)
}
