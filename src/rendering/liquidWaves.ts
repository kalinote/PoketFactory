import { detail, OVERVIEW } from './detail'
import { UP } from '@/world/space/geometry'
import { DIRECTIONS } from '@/core/directions'
import { intensity, pulseOpacity, type Motion } from './liquidMotion'

// Coordinates are local to a 38 px tile. Each face rotates to the top.
// A crest crosses the near half, meeting the other flows at the centre.
export function drawWaves(
  ctx: CanvasRenderingContext2D,
  state: Motion,
  seed: number,
  coverage: number,
  tint: string,
) {
  if (
    state.dir !== UP &&
    state.splash <= 0.18 &&
    state.collision < 0.05 &&
    state.streams.every((s) => Math.abs(s.speed) < 0.0001 && s.fall < 0.05 && s.rebound < 0.05)
  )
    return
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, 38, 38)
  ctx.clip()
  ctx.translate(19, 19)
  ctx.lineCap = 'round'
  const far = detail.level === OVERVIEW
  ctx.lineWidth = far ? 2 : 1.2
  ctx.strokeStyle = '#f1fffa'
  const pulse = (state.pulse + seed * 0.381966) % 1
  // Offset a deterministic scattering of tapered highlights. Distant
  // reaches don't pulse in lockstep, even at identical discharge.
  const speed = Math.hypot(state.vx, state.vy)
  const power = intensity(speed)
  if (power > 0.035) {
    const ux = state.vx / speed,
      uy = state.vy / speed
    const length = 3 + power * 8
    for (let i = 0; i < (far ? 2 : 6); i++) {
      const weight = Math.min(1, 2 + power * power * 4 - i)
      if (weight <= 0) break
      const a = (state.driftX + (seed % 997) * 0.618034 + i * 0.381966 + 0.13) % 1
      const b = (state.driftY + (seed % 541) * 0.754878 + i * 0.618034 + i * i * 0.081 + 0.25) % 1
      const x = 38 * a - 19,
        y = 38 * b - 19
      const fade = Math.min(1, pulseOpacity(a) * 2, pulseOpacity(b) * 2)
      ctx.globalAlpha = coverage * weight * power * 0.46 * fade
      ctx.beginPath()
      ctx.moveTo(x - length * ux, y - length * uy)
      ctx.quadraticCurveTo(x - ux * length * 0.5 + uy * 1.5, y - uy * length * 0.5 - ux * 1.5, x, y)
      ctx.stroke()
      ctx.globalAlpha *= 0.72
      ctx.fillStyle = '#f4fff9'
      ctx.fillRect(x - 0.7, y - 0.7, 1.4, 1.4)
    }
  }
  let curtain = 0
  for (const side of DIRECTIONS) {
    const stream = state.streams[side]!
    if (Math.max(stream.fall, stream.rebound, state.collision) < 0.05) continue
    ctx.save()
    ctx.rotate((side * Math.PI) / 2)
    if (state.collision > 0.15 && stream.speed > 0) {
      const t = (pulse + side * 0.23) % 1
      ctx.globalAlpha = coverage * state.collision * pulseOpacity(t) * 0.55
      ctx.beginPath()
      ctx.ellipse(0, -17 + 14 * t, 5, 2, 0, 0, Math.PI)
      ctx.stroke()
    }
    if (stream.rebound > 0.05) {
      // Curl back along the blocked far wall, never through it.
      for (const hand of [-1, 1]) {
        const t = (pulse + (hand > 0 ? 0.5 : 0)) % 1
        const angle = t * Math.PI
        ctx.globalAlpha = stream.rebound * coverage * pulseOpacity(t) * 0.8
        ctx.beginPath()
        ctx.arc(
          6 * hand,
          11,
          6,
          hand > 0 ? Math.PI - angle : angle,
          hand > 0 ? Math.PI - angle + 0.95 : angle - 0.95,
          hand < 0,
        )
        ctx.stroke()
      }
      ctx.globalAlpha = coverage * stream.rebound * pulseOpacity(pulse) * 0.65
      ctx.beginPath()
      ctx.ellipse(0, 18, 5 + pulse * 10, 1 + pulse * 7, 0, Math.PI, Math.PI * 2)
      ctx.stroke()
    }
    if (stream.fall > 0.04) {
      curtain = Math.max(curtain, stream.fall)
      const span = 3 + 8 * stream.fall
      ctx.fillStyle = tint
      ctx.globalAlpha = stream.fall * 0.78
      ctx.beginPath()
      ctx.moveTo(-span, -19)
      ctx.lineTo(span, -19)
      ctx.quadraticCurveTo(span * 0.65, -11, span * 0.85, -6)
      ctx.quadraticCurveTo(0, -2, -span * 0.85, -6)
      ctx.quadraticCurveTo(-span * 0.65, -11, -span, -19)
      ctx.fill()
      ctx.fillStyle = '#f4fff9'
      for (let i = 0; i < 5; i++) {
        const p = (pulse + i * 0.382) % 1
        ctx.globalAlpha = pulseOpacity(p) * stream.fall * 0.85
        ctx.fillRect((i - 2) * span * 0.42, -19 + 10 * p * p, 1.4, 3 + 3 * p)
      }
      ctx.translate(0, -5)
      splash(ctx, pulse, stream.fall)
    }
    ctx.restore()
  }
  if (state.collision > 0.2) {
    ctx.globalAlpha = coverage * state.collision * 0.35 * pulseOpacity(pulse)
    ctx.beginPath()
    ctx.ellipse(0, 0, 3 + 10 * pulse, 2 + 7 * pulse, 0, 0, 2 * Math.PI)
    ctx.stroke()
  }
  if (state.dir === UP && state.strength > 0.1) {
    ctx.globalAlpha = coverage * state.strength * 0.45 * pulseOpacity(pulse)
    ctx.beginPath()
    ctx.arc(0, 0, 3 + 7 * pulse, 0, Math.PI * 2)
    ctx.stroke()
  }
  if (state.splash > 0.18) {
    ctx.fillStyle = tint
    const strength = state.splash * Math.max(0, 1 - curtain * 3)
    ctx.globalAlpha = strength * 0.62
    ctx.fillRect(-2.5, -15, 5, 15)
    ctx.fillStyle = '#f4fff9'
    for (let i = 0; i < 3; i++) {
      const t = (pulse + i / 3) % 1
      ctx.globalAlpha = strength * pulseOpacity(t)
      ctx.fillRect(-2.5 + i * 2, -16 + 12 * t * t, 1, 4)
    }
    splash(ctx, pulse, strength)
  }
  ctx.restore()
}

function splash(ctx: CanvasRenderingContext2D, pulse: number, strength: number) {
  ctx.fillStyle = '#f4fff9'
  for (let i = 0; i < 2; i++) {
    const t = (pulse + 0.5 * i) % 1
    ctx.globalAlpha = strength * (1 - t) * pulseOpacity(t)
    ctx.beginPath()
    ctx.ellipse(0, 0, 3 + 13 * t, 1 + 9 * t, 0, 0, 2 * Math.PI)
    ctx.stroke()
    for (const hand of [-1, 1]) ctx.fillRect(hand * (3 + 9 * t), -24 * t * (1 - t) + 3 * i, 1.7, 1.7)
  }
}
