import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { CHEMICAL_REACTIONS } from '@/data/reactions'
import { ITEMS } from '@/data/items'
import { STORAGE_OUT_TIME } from '@/data/balance'
import { formatMass } from '@/buildings/items'
import { game } from '@/app/session'
import { getOre } from '@/world/grid'
import { isBeltType, isThermalChamber } from '@/buildings/kinds'
import { ui } from '@/ui/state'

export function getBuildingEfficiencyInfo(b) {
  const ratio = b.totalSec > 0.05 ? Math.max(0, Math.min(1, b.activeSec / b.totalSec)) : 0
  let maxPerMin = 0
  let unit = '个/分'
  if (b.type === 'miner') maxPerMin = 60 / 1.35
  else if (isThermalChamber(b.type)) maxPerMin = 60 / 1.5
  else if (b.type === 'assembler') {
    const rec = ASSEMBLER_RECIPES[b.recipe]
    maxPerMin = rec ? 60 / rec.time : 30
  } else if (isBeltType(b.type) || b.type === 'bridge') {
    maxPerMin = 1.85 * 60
    unit = '格/分'
  } else if (b.type === 'splitter') {
    maxPerMin = 1.85 * 1.25 * 60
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
    if (ore && ITEMS[ore]) outMassG = ITEMS[ore].massG
  } else if (isThermalChamber(b.type)) {
    const r = b.activeRuleId ? CHEMICAL_REACTIONS[b.activeRuleId] : null
    const key = (r && r.primaryOutput) || b.outputItem || null
    if (key && ITEMS[key]) outMassG = ITEMS[key].massG
  } else if (b.type === 'assembler' && ITEMS[b.recipe]) {
    outMassG = ITEMS[b.recipe].massG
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
