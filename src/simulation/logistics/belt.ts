import type { Belt } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { BELT_SPEED, DX, DY } from '@/data/balance'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { stepExposedItemThermals } from '@/simulation/thermal/exposed'

export function stepBelt(game: GameState, x: number, y: number, b: Belt, dt: number) {
  let working = false
  let tag = '空载'
  if (b.item && b.type === 'belt') {
    if (stepExposedItemThermals(game, x, y, b.item, dt)) {
      b.item = null
    }
  }
  if (b.item) {
    if (!b.item.moved) {
      const prevP = b.item.progress
      b.item.progress = Math.min(1, b.item.progress + dt * BELT_SPEED)
      if (b.item.progress > prevP) {
        working = true
        tag = '传输中'
      }
      if (b.item.progress >= 1) {
        const nx = x + DX[b.dir]
        const ny = y + DY[b.dir]
        if (
          tryInsertItem(
            game,
            nx,
            ny,
            b.item.type,
            b.dir,
            b.item.temp,
            b.item.mat || null,
            b.item.meltProg || 0,
          )
        ) {
          b.item = null
          working = true
          tag = '传输中'
        } else {
          tag = '出口堵塞'
        }
      }
    } else {
      working = true
      tag = '传输中'
    }
  }
  recordBuildingWork(b, dt, working, tag)
}
