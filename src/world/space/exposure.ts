import { inserts } from '@/data/interfaces'
import type { GameState } from '@/core/types/game'
import type { Face } from '@/core/types/space'
import { readAir } from '@/simulation/environment/air'
import { facePressure } from '@/simulation/space/liquid'
import { submerged } from './links'
import { adjacent, opposite, panelAt, solid } from './geometry'
import type { Edit } from './edit'

// Construction decisions use the same occupied cells from either side
// of a face. These warnings are advisory; the transaction is checked again
// at confirmation, including support, water displacement and refund rules.
export function exposure(
  game: GameState,
  edits: readonly Edit[],
  preview?: { risk: Set<number>; arrows?: Map<number, Face> },
) {
  const w = game.world,
    s = w.space
  let pressure = 0,
    hot = 0,
    wet = false
  function inspect(id: number, dir: Face, height = 0) {
    if (id < 0 || solid(w, id)) return
    const liquid = s.liquids.get(id)
    const air = readAir(game, id)
    const covered = !!liquid && submerged(w, id, dir, height)
    const t = Math.max(...(liquid?.layers.map((l) => l.temp) ?? []), s.deposits.get(id)?.temp ?? 0, air.temp)
    const absolute = facePressure(game, id, dir, height)
    if (covered) wet = true
    hot = Math.max(hot, t)
    pressure = Math.max(pressure, absolute)
    if (preview && (covered || t >= 80 || absolute > 1.15)) {
      // Highlight both sides of this actual opening. Show a transfer
      // direction only where the pressure head supports it.
      preview.risk.add(id)
      const other = adjacent(s, id, dir)
      if (other >= 0 && !solid(w, other)) {
        preview.risk.add(other)
        if (absolute > facePressure(game, other, opposite[dir], height) + 0.001)
          preview.arrows?.set(other, dir)
      }
    }
  }
  for (const e of edits) {
    if (!('dir' in e)) continue
    const old = panelAt(s, e.cell, e.dir)
    if (!old) continue
    if (e.action === 'remove' || old.material !== e.material) hot = Math.max(hot, old.temp)
    const removing = e.action === 'remove'
    const release =
      !removing &&
      (inserts[e.fitting] || e.fitting === 'valve' || e.fitting === 'outlet' || e.fitting === 'tap')
    const before =
      old.fitting === 'outlet' || old.fitting === 'tap' || old.fitting === 'valve' ? old.opening : 0
    if (removing || (release && (e.opening ?? 1) > (old.fitting === e.fitting ? before : 0))) {
      const height = removing ? 0 : (e.height ?? 0.05)
      inspect(e.cell, e.dir, height)
      if (removing || inserts[e.fitting] || e.fitting === 'valve')
        inspect(adjacent(s, e.cell, e.dir), opposite[e.dir], height)
    }
  }
  return [
    pressure > 1.15 ? '泄压 ' + pressure.toFixed(2) + ' bar' : '',
    hot >= 80 ? '高温 ' + Math.round(hot) + ' °C' : '',
    wet ? '可能泄液' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
