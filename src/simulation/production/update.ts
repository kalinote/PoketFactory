import { isBelt, isChamber } from '@/buildings/guards'
import type { GameState } from '@/core/types/game'
import { COLS, ROWS } from '@/data/balance'
import { stepCoal } from '@/simulation/electricity/coal'
import { stepBelt } from '@/simulation/logistics/belt'
import { stepBottler } from '@/simulation/logistics/bottler'
import { stepMerger } from '@/simulation/logistics/merger'
import { stepPacker } from '@/simulation/logistics/packer'
import { stepSplitter } from '@/simulation/logistics/splitter'
import { stepStorage } from '@/simulation/logistics/storage'
import { stepAssembler } from '@/simulation/production/assembler'
import { stepCaster } from '@/simulation/production/caster'
import { stepMiner } from '@/simulation/production/miner'
import { stepChamber } from '@/simulation/thermal/chamber'
import { getBuildingAt } from '@/world/grid'

export function updateProduction(game: GameState, dt: number) {
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b) continue

      if (isBelt(b)) {
        stepBelt(game, x, y, b, dt)
      } else if (b.type === 'splitter') {
        stepSplitter(game, x, y, b, dt)
      } else if (b.type === 'merger') {
        stepMerger(game, x, y, b, dt)
      } else if (b.type === 'storage') {
        stepStorage(game, x, y, b, dt)
      } else if (b.type === 'coal_gen') {
        stepCoal(game, x, y, b, dt)
      } else if (b.type === 'miner') {
        stepMiner(game, x, y, b, dt)
      } else if (isChamber(b)) {
        stepChamber(game, x, y, b, dt)
      } else if (b.type === 'packer') {
        stepPacker(game, x, y, b, dt)
      } else if (b.type === 'bottler') {
        stepBottler(game, x, y, b, dt)
      } else if (b.type === 'caster') {
        stepCaster(game, x, y, b, dt)
      } else if (b.type === 'assembler') {
        stepAssembler(game, x, y, b, dt)
      }
    }
  }
}
