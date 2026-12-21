import { getConnectedMergerSides } from '@/buildings/routing'
import { requiredAt } from '@/core/collections'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY } from '@/data/balance'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { stepExposedItemThermals } from '@/simulation/thermal/exposed'

export function stepMerger(game: GameState, x: number, y: number, b: Building<'merger'>, dt: number) {
  const sides = ['L', 'C', 'R']
  for (const sd of sides) {
    if (b.inSlots[sd] && stepExposedItemThermals(game, x, y, b.inSlots[sd], dt)) {
      b.inSlots[sd] = null
    }
  }
  if (Array.isArray(b.syncQueue) && b.syncQueue.length > 0) {
    for (let qi = b.syncQueue.length - 1; qi >= 0; qi--) {
      const qIt = b.syncQueue[qi]
      if (qIt && typeof qIt === 'object' && stepExposedItemThermals(game, x, y, qIt, dt)) {
        b.syncQueue.splice(qi, 1)
      }
    }
  }
  const nx = x + DX[b.dir]
  const ny = y + DY[b.dir]
  let working = false
  let tag = '空载'

  if (b.mode === 'sync') {
    const pushQueued = () => {
      const q = b.syncQueue[0]
      if (!q) return false
      const qType = typeof q === 'string' ? q : q.type
      const qTemp = typeof q === 'object' && q && typeof q.temp === 'number' ? q.temp : AMBIENT_TEMP
      const qMat = typeof q === 'object' && q ? q.mat || null : null
      return tryInsertItem(game, nx, ny, qType, b.dir, qTemp, qMat)
    }
    // If we have a pending synchronized batch, try to push next item out
    if (b.syncQueue.length > 0) {
      if (pushQueued()) {
        b.syncQueue.shift()
        working = true
        tag = '同步放行'
      } else {
        tag = '出口堵塞'
      }
    }
    if (b.syncQueue.length === 0) {
      const conn = getConnectedMergerSides(game, x, y, b.dir)
      if (conn.length > 0 && conn.every((sd) => b.inSlots[sd] && !b.inSlots[sd].moved)) {
        for (const sd of conn) {
          const sl = b.inSlots[sd]
          if (!sl) continue
          b.syncQueue.push({
            type: sl.type,
            temp: typeof sl.temp === 'number' ? sl.temp : AMBIENT_TEMP,
            mat: sl.mat || null,
          })
          b.inSlots[sd] = null
        }
        if (b.syncQueue.length > 0 && pushQueued()) {
          b.syncQueue.shift()
          working = true
          tag = '同步放行'
        }
      } else if (sides.some((sd) => b.inSlots[sd] !== null)) {
        tag = '等待缺料侧'
      }
    }
  } else {
    const ready = sides.filter((sd) => b.inSlots[sd] && !b.inSlots[sd].moved)
    if (ready.length > 0) {
      let chosen = null
      if (b.mode === 'alternate') {
        for (let k = 0; k < 3; k++) {
          const idx = (b.rr + k) % 3
          const sd = requiredAt(sides, idx)
          if (b.inSlots[sd] && !b.inSlots[sd].moved) {
            chosen = { sd, nextRr: (idx + 1) % 3 }
            break
          }
        }
      } else if (b.mode === 'prio_left') {
        const order = ['L', 'C', 'R']
        const sd = order.find((s0) => b.inSlots[s0] && !b.inSlots[s0].moved)
        if (sd) chosen = { sd }
      } else if (b.mode === 'prio_center') {
        const order = ['C', 'L', 'R']
        const sd = order.find((s0) => b.inSlots[s0] && !b.inSlots[s0].moved)
        if (sd) chosen = { sd }
      } else if (b.mode === 'prio_right') {
        const order = ['R', 'C', 'L']
        const sd = order.find((s0) => b.inSlots[s0] && !b.inSlots[s0].moved)
        if (sd) chosen = { sd }
      } else if (b.mode === 'random') {
        const sd = requiredAt(ready, Math.floor(game.random() * ready.length))
        chosen = { sd }
      }

      if (chosen) {
        const itemObj = b.inSlots[chosen.sd]
        if (itemObj && tryInsertItem(game, nx, ny, itemObj.type, b.dir, itemObj.temp, itemObj.mat || null)) {
          b.inSlots[chosen.sd] = null
          if (typeof chosen.nextRr === 'number') b.rr = chosen.nextRr
          working = true
          tag = '合流输出'
        } else {
          tag = '出口堵塞'
        }
      }
    }
  }
  recordBuildingWork(b, dt, working, tag)
}
