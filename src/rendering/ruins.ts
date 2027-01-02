import type { Located } from '@/core/types/building'
import { game } from '@/app/session'
import { ui } from '@/ui/state'
import { getBuildingAt } from '@/world/grid'
import { columnAt } from '@/world/space/surface'
import { detail, OVERVIEW } from './detail'
import { ctx } from './surface'

// Paint only under surviving parts. A filled gap or a removed section
// immediately gives the ground back to normal terrain and device art.
export function drawOldFootings(parts: Located[]) {
  const t = ui.tileSize
  for (const { x, y, b } of parts) {
    ctx.save()
    ctx.translate(x * t, y * t)
    ctx.scale(t / 38, t / 38)
    const seed = x * 193 + y * 97
    ctx.fillStyle = '#23282b99'
    ctx.fillRect(0, 1, 38, 38)
    ctx.fillStyle = seed % 3 ? '#68645a' : '#736959'
    ctx.fillRect(0, 0, 37, 36)
    ctx.fillStyle = '#a29c80'
    ctx.fillRect(1, 0, 33, 1.5)
    ctx.fillRect(0, 1, 1, 27)
    if (detail.level !== OVERVIEW) {
      ctx.fillStyle = '#343432'
      for (const edge of [3, 32]) {
        ctx.fillRect(edge, 3, 2, 2)
        ctx.fillRect(edge, 31, 2, 2)
      }
      for (let i = 0; i < 16; i++) {
        ctx.fillStyle = i % 3 ? '#332e295e' : '#baaa874d'
        ctx.fillRect((seed + i * i * 13) % 35, (seed * 7 + i * 11) % 35, (i % 4) + 1, 1 + (i % 2))
      }
      ctx.fillStyle = '#372e25'
      ctx.fillRect(6, 32, 15, 4)
      ctx.fillStyle = '#d7a84a'
      for (const a of [7, 13, 19]) {
        ctx.fillRect(a, 32, 2, 2)
        ctx.fillRect(a - 1, 34, 2, 2)
      }
    }
    ctx.restore()
    // Exposed ends on either side of a missing tile, with a jagged
    // break. The debris never covers new foundations or liquid.
    for (const dx of [0, 1]) {
      const dy = 1 - dx
      if (
        getBuildingAt(game, x + dx * 2, y + dy * 2)?.relic !== b.relic ||
        getBuildingAt(game, x + dx, y + dy)
      )
        continue
      const c = columnAt(game.world, x + dx, y + dy)
      if (c.bed !== 0 || c.cap || c.depth || c.device >= 0) continue
      ctx.save()
      ctx.translate((x + dx + 0.5) * t, (y + dy + 0.5) * t)
      ctx.scale(t / 38, t / 38)
      if (dy) ctx.rotate(Math.PI / 2)
      for (let i = 0; i < 2; i++) {
        ctx.fillStyle = '#29231e88'
        ctx.fillRect(-19, -8, 11, 19)
        ctx.fillStyle = '#655946'
        ctx.fillRect(-19, -10, 8, 18)
        ctx.fillStyle = '#a47c51'
        ctx.fillRect(-19, -9, 9, 2)
        ctx.fillStyle = '#3d3027'
        ctx.fillRect(-18, -3, 12, 5)
        ctx.fillStyle = '#bb6836'
        ctx.fillRect(-19, -4, 10, 2)
        ctx.fillRect(-9, -4, 3, 4)
        ctx.fillStyle = '#49382d'
        ctx.fillRect(-6, 5, 5, 4)
        ctx.fillRect(2, 11, 3, 3)
        ctx.fillStyle = '#b89b73'
        ctx.fillRect(-6, 5, 4, 1)
        ctx.rotate(Math.PI)
      }
      ctx.restore()
    }
  }
}

export function drawPatina(parts: Located[]) {
  const t = ui.tileSize
  for (const { x, y } of parts) {
    ctx.save()
    ctx.translate(x * t, y * t)
    ctx.scale(t / 38, t / 38)
    ctx.fillStyle = '#b363293b'
    ctx.fillRect(1, 1, 36, 35)
    if (detail.level !== OVERVIEW) {
      ctx.translate(19, 19)
      ctx.rotate((((x + y) % 4) * Math.PI) / 2)
      for (const corner of [0, 1]) {
        ctx.fillStyle = '#5a2e1f'
        ctx.fillRect(-17, -16, 10, 4)
        ctx.fillRect(-17, -15, 4, 8)
        ctx.fillStyle = '#ac5c30'
        ctx.fillRect(-17, -17, 8, 3)
        ctx.fillRect(-17, -14, 3, 5)
        ctx.fillRect(-14, -12, 3, 2)
        ctx.fillRect(-10, -13, 2, 2)
        ctx.fillStyle = '#de9550'
        ctx.fillRect(-16, -17, 5, 1)
        ctx.fillRect(-16, -15, 2, 2)
        ctx.fillRect(-5, -16, 3, 1)
        if (!corner) {
          ctx.fillStyle = '#323d27'
          ctx.fillRect(-18, -4, 6, 4)
          ctx.fillStyle = '#a4af56'
          ctx.fillRect(-17, -7, 2, 5)
          ctx.fillRect(-14, -5, 2, 2)
        }
        ctx.rotate(Math.PI)
      }
    }
    ctx.restore()
  }
}
