import { isContainer } from '@/buildings/guards'
import type { GameState } from '@/core/types/game'
import { COLS, ROWS } from '@/data/balance'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt } from '@/world/grid'

export function resetMovement(game: GameState, dt: number) {
  // Reset moved flags & decay bridge pulses
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b) continue
      if (isContainer(b)) {
        b.meterDt = dt
        b.faceRates = undefined
        b.gasFaceRates = undefined
      }
      if (b.flowWarning) b.flowWarning = undefined
      if (b.type === 'vent') {
        b.venting = false
        b.ventRate = 0
        b.dischargedSL = 0
      }
      if (b.type === 'bridge') {
        const passing = b.nsPulse > 0 || b.ewPulse > 0
        recordBuildingWork(b, dt, passing, passing ? '通行中' : '待机')
        if (b.nsPulse > 0) b.nsPulse = Math.max(0, b.nsPulse - dt)
        if (b.ewPulse > 0) b.ewPulse = Math.max(0, b.ewPulse - dt)
      }
      if ('item' in b && b.item) b.item.moved = false
      if (b.type === 'merger') {
        for (const k of ['L', 'C', 'R']) {
          if (b.inSlots[k]) b.inSlots[k].moved = false
        }
      }
    }
  }
}
