import { requiredAt } from '@/core/collections'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Item } from '@/core/types/material'
import {
  AMBIENT_TEMP,
  DX,
  DY,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
} from '@/data/balance'
import { cloneSolidMat, evalSolidEntity } from '@/simulation/chemistry/materials'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'

export function stepPacker(game: GameState, x: number, y: number, b: Building<'packer'>, dt: number) {
  if (!Array.isArray(b.buf)) b.buf = []
  if (!Array.isArray(b.outQueue)) b.outQueue = []
  const ox = x + DX[b.dir]
  const oy = y + DY[b.dir]
  let working = false
  let tag = b.mode === 'unpack' ? '待拆包' : '待料'

  const tryFlushPackerOut = () => {
    if (b.outQueue.length === 0) return false
    const head = requiredAt(b.outQueue, 0)
    if (
      tryInsertItem(
        game,
        ox,
        oy,
        head.type,
        b.dir,
        head.temp ?? AMBIENT_TEMP,
        head.mat || null,
        head.meltProg || 0,
      )
    ) {
      b.outQueue.shift()
      return true
    }
    return false
  }

  const sealPackage = (itemsList: Item[]): Item => {
    let massSum = 0,
      tempWeighted = 0
    const cloned = itemsList.map((it) => {
      const ev = evalSolidEntity(it)
      const m = (ev && ev.massG) || 500
      const t = typeof it.temp === 'number' ? it.temp : AMBIENT_TEMP
      massSum += m
      tempWeighted += m * t
      return { type: it.type, temp: t, mat: cloneSolidMat(it.mat) }
    })
    const avgT = massSum > 0 ? tempWeighted / massSum : AMBIENT_TEMP
    return {
      type: 'package',
      temp: avgT,
      mat: { kind: 'package', items: cloned },
      meltProg: 0,
    }
  }

  if (b.mode === 'unpack') {
    if (b.outQueue.length > 0) {
      if (tryFlushPackerOut()) {
        working = true
        tag = `解包中 (余${b.outQueue.length})`
      } else {
        tag = '出口堵塞'
      }
    }
  } else {
    if (b.outQueue.length > 0) {
      if (tryFlushPackerOut()) working = true
    }
    if (b.packPolicy === 'timer') {
      const interval = Math.max(0.5, Number(b.packIntervalSec) || PACKER_DEFAULT_INTERVAL)
      if (b.buf.length > 0) {
        b.packTimer = (b.packTimer || 0) + dt
        working = true
        if (b.packTimer >= interval && b.outQueue.length < 2) {
          const batch = b.buf.splice(0, PACKER_MAX_ITEMS)
          b.outQueue.push(sealPackage(batch))
          b.packTimer = 0
          tryFlushPackerOut()
          tag = '定时发包'
        } else if (b.buf.length >= PACKER_MAX_ITEMS) {
          tag = `满载等待 (${Math.max(0, interval - b.packTimer).toFixed(1)}s)`
        } else {
          tag = `定时集包 ${b.buf.length}/${PACKER_MAX_ITEMS} (${Math.max(0, interval - b.packTimer).toFixed(1)}s)`
        }
      } else {
        b.packTimer = 0
        tag = b.outQueue.length > 0 ? '出口堵塞' : '待料'
      }
    } else {
      const targetCnt = Math.max(
        1,
        Math.min(PACKER_MAX_ITEMS, Math.round(b.packTargetCount || PACKER_DEFAULT_COUNT)),
      )
      b.packTimer = 0
      if (b.buf.length >= targetCnt && b.outQueue.length < 2) {
        const batch = b.buf.splice(0, targetCnt)
        b.outQueue.push(sealPackage(batch))
        tryFlushPackerOut()
        working = true
        tag = '定量发包'
      } else if (b.buf.length > 0) {
        tag = `定量集包 ${b.buf.length}/${targetCnt}`
      } else if (b.outQueue.length > 0) {
        tag = '出口堵塞'
      }
    }
  }
  recordBuildingWork(b, dt, working, tag)
}
