import { COLS, ROWS } from '@/data/balance'
import { isBeltType, isThermalChamber } from '@/buildings/kinds'
import { stepAssembler } from '@/simulation/production/assembler'
import { stepBelt } from '@/simulation/logistics/belt'
import { stepBottler } from '@/simulation/logistics/bottler'
import { stepCaster } from '@/simulation/production/caster'
import { stepChamber } from '@/simulation/thermal/chamber'
import { stepCoal } from '@/simulation/electricity/coal'
import { stepMerger } from '@/simulation/logistics/merger'
import { stepMiner } from '@/simulation/production/miner'
import { stepPacker } from '@/simulation/logistics/packer'
import { stepSplitter } from '@/simulation/logistics/splitter'
import { stepStorage } from '@/simulation/logistics/storage'

export function updateProduction(game, dt) {
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = game.world.grid[y][x]
      if (!b) continue

      if (isBeltType(b.type)) {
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
      } else if (isThermalChamber(b.type)) {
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
