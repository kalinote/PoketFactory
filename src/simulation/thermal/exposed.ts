import type { GameState } from '@/core/types/game'
import type { Item } from '@/core/types/material'
import { AMBIENT_TEMP } from '@/data/balance'
import { cToK } from '@/data/substances'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { addEnvHeat, coolAndEmitEnvHeat } from '@/simulation/environment/temperature'

// Exposed conveyor item thermal exchange with local air (envTempGrid + envWindBoost)
// and generic phase-change melting based purely on material meltC (returns true if melted away)
export function stepExposedItemThermals(game: GameState, x: number, y: number, itemObj: Item, dt: number) {
  if (!itemObj || dt <= 0) return false
  const ev = evalSolidEntity(itemObj)
  const massFactor = ev && ev.massG ? Math.max(0.5, Math.min(2.2, 1200 / ev.massG)) : 1.0
  const rate = 0.085 * massFactor
  const emitScale = 0.09 / Math.max(0.5, massFactor)
  itemObj.temp = coolAndEmitEnvHeat(
    game,
    x,
    y,
    typeof itemObj.temp === 'number' ? itemObj.temp : AMBIENT_TEMP,
    dt,
    rate,
    emitScale,
  )
  const curK = cToK(itemObj.temp)
  if (ev && typeof ev.meltK === 'number' && curK > ev.meltK + 0.5) {
    const overK = curK - ev.meltK
    itemObj.meltProg = (itemObj.meltProg || 0) + (0.06 + Math.min(2.5, overK * 0.008)) * dt
    addEnvHeat(game, x, y, -Math.min(1.5, overK * 0.04) * dt)
    if (itemObj.meltProg >= 1) {
      game.emit({ type: 'spark', x: x + 0.5, y: y + 0.5, color: ev.color || '#38bdf8' })
      game.emit({
        type: 'float',
        x: x + 0.5,
        y: y + 0.25,
        text: `${ev.fullName} 超熔点融化`,
        color: '#fb923c',
      })
      return true
    }
  } else if (itemObj.meltProg) {
    itemObj.meltProg = Math.max(0, itemObj.meltProg - 0.1 * dt)
  }
  return false
}
