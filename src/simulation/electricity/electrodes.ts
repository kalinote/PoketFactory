import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY } from '@/data/balance'
import { plateWear } from '../chemistry/inventory'
import { installedStorage } from './electrochem'
import { getBuildingAt, inBounds } from '@/world/grid'
import { tryInsertItem } from '../logistics/transfer'
import { recomputePowerGrid } from './power'

// Keep partially reacted plates in their slot. Returning one as a fresh
// ingot would reset its wear and allow the same material to be used twice.
export function unloadPlate(
  game: GameState,
  x: number,
  y: number,
  b: Building<'cell'>,
  pole: 'anode' | 'cathode',
) {
  const plates = b[pole]
  if (!plates.length) return '此处没有电极'
  const index = pole === 'anode' ? 0 : 1
  const storage = installedStorage(b)
  const wear = plateWear(b)
  const reserved =
    b.pbRxnProg > 0 ? storage?.charged[index] : b.pbChargeProg > 0 ? storage?.spent[index] : null
  const plateIndex = plates.findIndex((s, i) => {
    const locked = reserved === s.type || (pole === 'anode' && (wear[s.type] ?? 0) > 0)
    return !locked || plates.findIndex((p) => p.type === s.type) !== i
  })
  const plate = plates[plateIndex]
  if (!plate) return '电极反应未完成，暂时不能取出'
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny) || getBuildingAt(game, nx, ny)?.type !== 'storage') continue
    if (!tryInsertItem(game, nx, ny, plate.type, d, b.temp, plate.mat)) continue
    plates.splice(plateIndex, 1)
    b.activeSystemId = null
    b.storageActive = false
    b.reactionLabel = b.reactionEquation = undefined
    b.socPct = b.genKW = b.chargeKW = b.voltageV = 0
    b.energy = undefined
    b.thermal = undefined
    b.stateTag = '等待电极'
    recomputePowerGrid(game)
    return '已退回相邻缓存箱'
  }
  return '请在旁边放置有空位的缓存箱，输入面朝向槽体'
}
