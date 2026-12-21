import { game } from '@/app/session'
import { isBelt, isChamber } from '@/buildings/guards'
import { formatMass } from '@/buildings/items'
import type { Building } from '@/core/types/building'
import { BELT_SPEED, MINER_TIME, SMELT_TIME, STORAGE_OUT_TIME } from '@/data/balance'
import { ITEMS } from '@/data/items'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { ui } from '@/ui/state'
import { getOre } from '@/world/grid'

export function getBuildingEfficiencyInfo(b: Building) {
  const ratio = b.totalSec > 0.05 ? Math.max(0, Math.min(1, b.activeSec / b.totalSec)) : 0
  let maxPerMin = 0
  let unit = '个/分'
  if (b.type === 'miner') maxPerMin = 60 / MINER_TIME
  else if (isChamber(b)) maxPerMin = 60 / SMELT_TIME
  else if (b.type === 'assembler') {
    const rec = ASSEMBLER_RECIPES[b.recipe]
    maxPerMin = rec ? 60 / rec.time : 30
  } else if (isBelt(b) || b.type === 'bridge') {
    maxPerMin = BELT_SPEED * 60
    unit = '格/分'
  } else if (b.type === 'splitter') {
    maxPerMin = BELT_SPEED * 1.25 * 60
    unit = '格/分'
  } else if (b.type === 'merger' || b.type === 'storage' || b.type === 'packer' || b.type === 'bottler') {
    maxPerMin = 60 / STORAGE_OUT_TIME
    unit = '个/分'
  }
  const scaledMax = maxPerMin * game.runtime.speedMult
  const actual = scaledMax * ratio
  let outMassG = 0
  if (b.type === 'miner' && ui.selectedCell) {
    const ore = getOre(game, ui.selectedCell.x, ui.selectedCell.y)
    if (ore) outMassG = ITEMS[ore]?.massG ?? 0
  } else if (isChamber(b)) {
    const r = b.activeRuleId ? CHEMICAL_REACTIONS[b.activeRuleId] : null
    const key = (r && r.primaryOutput) || b.outputItem || null
    if (key) outMassG = ITEMS[key]?.massG ?? 0
  } else if (b.type === 'assembler') {
    outMassG = ITEMS[b.recipe]?.massG ?? 0
  }
  return {
    pct: Math.round(ratio * 100),
    actual: actual.toFixed(1),
    actualNum: actual,
    max: scaledMax.toFixed(0),
    unit,
    massRateStr: outMassG > 0 ? `${formatMass(actual * outMassG)}/分` : '',
    stateTag: b.stateTag || '待机',
  }
}
