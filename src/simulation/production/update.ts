import { machines } from '@/simulation/machines'
import { isBelt, isChamber } from '@/buildings/guards'
import type { GameState } from '@/core/types/game'
import { stepBelt, type BeltArrival } from '@/simulation/logistics/belt'
import { stepBottler } from '@/simulation/logistics/bottler'
import { stepMerger } from '@/simulation/logistics/merger'
import { stepPacker } from '@/simulation/logistics/packer'
import { stepSplitter } from '@/simulation/logistics/splitter'
import { stepStorage } from '@/simulation/logistics/storage'
import { stepAssembler } from '@/simulation/production/assembler'
import { stepCaster } from '@/simulation/production/caster'
import { stepMiner } from '@/simulation/production/miner'
import { stepChamber } from '@/simulation/thermal/chamber'

export function updateProduction(game: GameState, dt: number, arrivals: BeltArrival[]) {
  for (const { x, y, b } of machines(game.world)) {
    if (isBelt(b)) {
      stepBelt(game, x, y, b, dt, arrivals)
    } else if (b.type === 'splitter') {
      stepSplitter(game, x, y, b, dt)
    } else if (b.type === 'merger') {
      stepMerger(game, x, y, b, dt)
    } else if (b.type === 'storage') {
      stepStorage(game, x, y, b, dt)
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
