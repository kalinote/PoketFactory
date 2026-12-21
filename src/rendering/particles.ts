import { requiredAt } from '@/core/collections'
import { ctx } from '@/rendering/surface'
import { ui } from '@/ui/state'

// ===== Simulation Logic =====
export function spawnFloatText(gx: number, gy: number, text: string, color: string) {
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
    } else {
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
    } else {
      ctx.fillStyle = p.color
      ctx.beginPath()
      ctx.arc(p.x * ui.tileSize, p.y * ui.tileSize, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
}
