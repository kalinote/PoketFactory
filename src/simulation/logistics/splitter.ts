import { requiredAt } from '@/core/collections'
import { rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { BELT_SPEED, DX, DY } from '@/data/balance'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { stepExposedItemThermals } from '@/simulation/thermal/exposed'

export function stepSplitter(game: GameState, x: number, y: number, b: Building<'splitter'>, dt: number) {
  let working = false
  let tag = '空载'
  if (b.item) {
    if (stepExposedItemThermals(game, x, y, b.item, dt)) {
      b.item = null
    }
  }
  if (b.item) {
    if (!b.item.moved) {
      const prevP = b.item.progress
      b.item.progress = Math.min(1, b.item.progress + dt * BELT_SPEED * 1.25)
      if (b.item.progress > prevP) {
        working = true
        tag = '分流中'
      }
      if (b.item.progress >= 1) {
        const dirs = [b.dir, rotate(b.dir), rotate(b.dir, -1)]
        let sent = false
        for (let k = 0; k < 3; k++) {
          const idx = (b.rr + k) % 3
          const d = requiredAt(dirs, idx)
          const nx = x + DX[d]
          const ny = y + DY[d]
          if (
            tryInsertItem(game, nx, ny, b.item.type, d, b.item.temp, b.item.mat || null, b.item.meltProg || 0)
          ) {
            b.item = null
            b.rr = (idx + 1) % 3
            sent = true
            break
          }
        }
        if (sent) {
          working = true
          tag = '分流中'
        } else {
          tag = '出口堵塞'
        }
      }
    } else {
      working = true
      tag = '分流中'
    }
  }
  recordBuildingWork(b, dt, working, tag)
}
