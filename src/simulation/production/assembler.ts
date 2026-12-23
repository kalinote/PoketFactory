import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY } from '@/data/balance'
import { evalSolidEntity } from '../chemistry/materials'
import { addStock } from '../chemistry/inventory'
import type { Amounts } from '@/core/types/material'
import { ITEMS } from '@/data/items'
import { ASSEMBLER_RECIPES } from '@/data/recipes'
import { coolAndEmitEnvHeat } from '@/simulation/environment/temperature'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'

export function stepAssembler(game: GameState, x: number, y: number, b: Building<'assembler'>, dt: number) {
  const pFactor = b.powered ? b.powerRatio : 0
  const rec = ASSEMBLER_RECIPES[b.recipe] ?? ASSEMBLER_RECIPES.circuit
  if (!b.crafting && !b.outputItem && pFactor > 0) {
    let ready = true
    for (const [k, need] of Object.entries(rec.inputs)) {
      if ((b.buffer[k] || 0) < need) {
        ready = false
        break
      }
    }
    if (ready) {
      const stock: Amounts = {}
      let massTempSum = 0
      let massSum = 0
      for (const [k, need] of Object.entries(rec.inputs)) {
        b.buffer[k] = (b.buffer[k] ?? 0) - need
        const itemMass = (ITEMS[k] && ITEMS[k].massG) || 1000
        const tArr = b.bufferTemps && Array.isArray(b.bufferTemps[k]) ? b.bufferTemps[k] : []
        for (let n = 0; n < need; n++) {
          const tIn = tArr.shift() ?? AMBIENT_TEMP
          const mat = b.bufferMats?.[k]?.shift()
          if (!b.legacy && rec.machineForm) addStock(stock, evalSolidEntity({ type: k, mat }).comp, itemMass)
          massTempSum += itemMass * tIn
          massSum += itemMass
        }
      }
      if (!b.legacy && rec.machineForm)
        b.outputMat = { ...evalSolidEntity({ form: rec.machineForm, comp: stock }), origin: 'machined' }
      const avgInTemp = massSum > 0 ? massTempSum / massSum : AMBIENT_TEMP
      const workHeat = rec.id === 'core' ? 35 : 20
      // Inherit mass-weighted input heat + machining/soldering heat, with natural cooling during craft
      b.outputTemp = coolAndEmitEnvHeat(game, x, y, avgInTemp + workHeat, rec.time, 0.06, 0.12)
      b.crafting = true
      b.progress = 0
    }
  }
  let working = false
  if (b.crafting && pFactor > 0) {
    working = true
    b.progress += (dt * pFactor) / rec.time
    if (b.progress >= 1) {
      b.outputItem = rec.id
      game.emit({ type: 'produced', station: 'assembler', x, y, color: ITEMS[rec.id].color })
      b.crafting = false
      b.progress = 0
    }
  }
  if (b.outputItem) {
    const nx = x + DX[b.dir]
    const ny = y + DY[b.dir]
    const outT = typeof b.outputTemp === 'number' ? b.outputTemp : AMBIENT_TEMP
    if (tryInsertItem(game, nx, ny, b.outputItem, b.dir, outT, b.outputMat)) {
      b.outputItem = null
      b.outputMat = null
    }
  }
  const tag = !b.powered
    ? '未供电'
    : pFactor <= 0
      ? '电网停电'
      : working
        ? pFactor < 1
          ? '电力不足'
          : '制造中'
        : b.outputItem
          ? '出口堵塞'
          : '等待原料'
  recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
}
