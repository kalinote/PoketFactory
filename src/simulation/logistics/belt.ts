import { isBelt } from '@/buildings/guards'
import { buildingAt, cellId, opposite } from '@/world/space/geometry'
import { joint, wetTrack } from '@/world/space/lines'
import type { Belt } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { resistanceLength } from '@/data/scale'
import { BELT_SPEED, DX, DY } from '@/data/balance'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { stepExposedItemThermals } from '@/simulation/thermal/exposed'

export interface BeltArrival {
  from: Belt
  to: number
}
// Reserve against a common post-production snapshot. Never let a
// later level reset a newly arrived item's moved flag in the same tick.
export function finishInclines(game: GameState, arrivals: BeltArrival[], dt: number) {
  const receivers = new Map<Belt, Belt>()
  for (const { from, to } of arrivals) {
    const target = buildingAt(game.world, to)
    if (
      !isBelt(target) ||
      target.item ||
      receivers.has(target) ||
      (target.type === 'belt' && wetTrack(game.world, to))
    ) {
      recordBuildingWork(from, dt, false, '出口堵塞')
      continue
    }
    receivers.set(target, from)
  }
  for (const [target, from] of receivers) {
    const item = from.item!
    item.progress = 0
    item.fromDir = opposite[from.dir]
    item.moved = true
    target.item = item
    from.item = null
    recordBuildingWork(from, dt, true, '传输中')
  }
}
export function stepBelt(
  game: GameState,
  x: number,
  y: number,
  b: Belt,
  dt: number,
  arrivals: BeltArrival[],
) {
  const w = game.world,
    id = cellId(x, y, w.level)
  if (b.type === 'belt' && wetTrack(w, id)) {
    recordBuildingWork(b, dt, false, '轨面浸液')
    return
  }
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
      const slope = joint(w.space, id, b.dir)
      b.item.progress = Math.min(
        1,
        b.item.progress + (dt * BELT_SPEED) / (slope === undefined ? 1 : resistanceLength(w.space, b.dir, 1)),
      )
      if (b.item.progress > prevP) {
        working = true
        tag = '传输中'
      }
      if (b.item.progress >= 1) {
        if (slope !== undefined) {
          arrivals.push({ from: b, to: slope })
          return
        }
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
