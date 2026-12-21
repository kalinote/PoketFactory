import { AMBIENT_TEMP, DX, DY, STORAGE_CAP, STORAGE_OUT_TIME } from '@/data/balance'
import { ITEMS } from '@/data/items'
import { coolAndEmitEnvHeat } from '@/simulation/environment/temperature'
import { getEffectiveStorageOutMask } from '@/buildings/routing'
import { getPortFilterList } from '@/buildings/ports'
import { isIncomingBeltAt } from '@/buildings/connections'
import { recordBuildingWork } from '@/simulation/telemetry'
import { storageItemKey, storageItemTemp } from '@/buildings/items'
import { tryInsertItem } from '@/simulation/logistics/transfer'

export function stepStorage(game, x, y, b, dt) {
  let working = false
  const effOut = getEffectiveStorageOutMask(game, x, y, b)
  const outDirs = []
  for (let d = 0; d < 4; d++) {
    if (effOut & (1 << d)) outDirs.push(d)
  }
  let tag = b.items.length === 0 ? '空箱' : b.outPaused || outDirs.length === 0 ? '仅存储' : '缓存中'
  for (let si = 0; si < b.items.length; si++) {
    if (typeof b.items[si] === 'string') b.items[si] = { type: b.items[si], temp: AMBIENT_TEMP }
    else b.items[si].temp = coolAndEmitEnvHeat(game, x, y, b.items[si].temp, dt, 0.025, 0.06)
  }
  if (!b.outPaused && outDirs.length > 0 && b.items.length > 0) {
    b.outTimer += dt
    if (b.outTimer >= STORAGE_OUT_TIME) {
      let sent = false
      const claimedItems = new Set()
      const dirFilters = {}
      for (const d of outDirs) {
        const flt = getPortFilterList(b, d).filter((k) => !!ITEMS[k])
        dirFilters[d] = flt
        for (const k of flt) claimedItems.add(k)
      }
      const trySendFromStorage = (onlyFiltered) => {
        for (let k = 0; k < outDirs.length; k++) {
          const idx = ((b.rr || 0) + k) % outDirs.length
          const d = outDirs[idx]
          const flt = dirFilters[d]
          if (onlyFiltered ? flt.length === 0 : flt.length > 0) continue
          const nx = x + DX[d]
          const ny = y + DY[d]
          if (isIncomingBeltAt(game, nx, ny, d)) continue
          const pickIdx = b.items.findIndex((it) => {
            const ik = storageItemKey(it)
            return onlyFiltered ? flt.includes(ik) : !claimedItems.has(ik)
          })
          if (pickIdx < 0) continue
          const itObj = b.items[pickIdx]
          if (
            tryInsertItem(game, nx, ny, storageItemKey(itObj), d, storageItemTemp(itObj), itObj?.mat || null)
          ) {
            b.items.splice(pickIdx, 1)
            b.outTimer = 0
            b.rr = (idx + 1) % outDirs.length
            working = true
            sent = true
            tag = '输出中'
            return true
          }
        }
        return false
      }
      if (!trySendFromStorage(true)) trySendFromStorage(false)
      if (!sent) {
        b.outTimer = STORAGE_OUT_TIME
        tag = b.items.length >= STORAGE_CAP ? '已满堵塞' : '出口堵塞'
      }
    } else {
      working = true
      tag = '输出中'
    }
  } else if (b.items.length >= STORAGE_CAP) {
    tag = '已存满'
  }
  recordBuildingWork(b, dt, working, tag)
}
