import { requiredAt } from '@/core/collections'
import { ctx } from '@/rendering/surface'
import { ui } from '@/ui/state'

import type { GameEvent } from '@/core/types/game'
import { cam } from './camera'
const MAX_PARTICLES = 180
export function spawnProduction(event: Extract<GameEvent, { type: 'produced' }>) {
  const { station, color } = event
  const x = event.x + 0.5,
    y = event.y + 0.5
  const scale = cam.zoom * ui.tileSize
  const sx = cam.x + x * scale,
    sy = cam.y + y * scale
  if (
    sx < 0 ||
    sy < 0 ||
    sx > ui.viewW ||
    sy > ui.viewH ||
    scale < 16 ||
    ui.particles.length >= MAX_PARTICLES - 8
  )
    return false
  ui.particles.push({
    kind: 'pulse',
    x,
    y,
    vy: 0,
    color,
    life: 0.34,
    maxLife: 0.34,
    radius: station === 'miner' ? 0.58 : 0.76,
  })
  const count = station === 'miner' ? 3 : 5
  for (let i = 0; i < count; i++) {
    const vx = (i - (count - 1) / 2) * 0.55
    ui.particles.push({
      kind: 'dot',
      x: x + vx * 0.19,
      y: y - 0.1,
      vy: -1.8 + Math.abs(vx) * 0.5,
      vx,
      color,
      life: 0.33,
      maxLife: 0.33,
    })
  }
  return true
}
export function spawnFloatText(gx: number, gy: number, text: string, color: string) {
  if (/^\+\$\d+$/.test(text)) {
    // Sum rapid deliveries through the same port into one readable receipt.
    const last = ui.particles.find(
      (p) => p.kind === 'text' && p.x === gx && Math.abs(p.y - gy) < 0.18 && /^\+\$\d+$/.test(p.text),
    )
    if (last?.kind === 'text') {
      last.text = '+$' + (Number(last.text.slice(2)) + Number(text.slice(2)))
      last.life = last.maxLife
      return
    }
  }
  if (ui.particles.length >= MAX_PARTICLES) ui.particles.shift()
  ui.particles.push({
    kind: 'text',
    x: gx,
    y: gy,
    vy: -0.9,
    text,
    color,
    life: 0.95,
    maxLife: 0.95,
  })
}

export function spawnSpark(gx: number, gy: number, color: string) {
  if (ui.particles.length > MAX_PARTICLES - 6) return
  for (let i = 0; i < 6; i++) {
    const ang = (Math.PI * 2 * i) / 6 + Math.random() * 0.4
    const spd = 0.8 + Math.random() * 1.1
    ui.particles.push({
      kind: 'dot',
      x: gx,
      y: gy,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      color,
      life: 0.45,
      maxLife: 0.45,
    })
  }
}

export function stepParticles(dt: number) {
  for (let i = ui.particles.length - 1; i >= 0; i--) {
    const p = requiredAt(ui.particles, i)
    p.life -= dt
    if (p.life <= 0) {
      ui.particles.splice(i, 1)
      continue
    }
    if (p.kind === 'text') {
      p.y += p.vy * dt
    } else if (p.kind === 'dot') {
      p.vy += 4.8 * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
    }
  }
}

export function drawParticles() {
  // 6. Particles & floating rewards
  for (const p of ui.particles) {
    const alpha = Math.max(0, p.life / p.maxLife)
    ctx.save()
    ctx.globalAlpha = alpha
    if (p.kind === 'text') {
      ctx.font = `800 ${Math.max(11, Math.round(ui.tileSize * 0.36))}px sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = '#0b111c'
      ctx.fillText(p.text, p.x * ui.tileSize + 1, p.y * ui.tileSize + 1)
      ctx.fillStyle = p.color
      ctx.fillText(p.text, p.x * ui.tileSize, p.y * ui.tileSize)
    } else if (p.kind === 'pulse') {
      ctx.lineWidth = 2.6 * alpha
      ctx.strokeStyle = p.color
      ctx.beginPath()
      ctx.arc(
        p.x * ui.tileSize,
        p.y * ui.tileSize,
        ui.tileSize * p.radius * (1 - alpha * 0.7),
        0,
        Math.PI * 2,
      )
      ctx.stroke()
    } else {
      ctx.fillStyle = p.color
      ctx.beginPath()
      ctx.arc(p.x * ui.tileSize, p.y * ui.tileSize, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
}
