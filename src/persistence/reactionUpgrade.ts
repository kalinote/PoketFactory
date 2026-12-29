import type { GameState } from '@/core/types/game'
import { saveOriginal } from './backups'
import { SAVE_KEY } from './version'
import { activation, assess, paths } from '@/simulation/space/chemistry'
import { siteOf, solid } from '@/world/space/geometry'
import { formatLevel } from '@/data/structure'
import { MIX_STEP } from '@/data/atmosphere'

export const previousChemistry = new WeakSet<GameState['world']['space']>()
const changes = new WeakMap<GameState['world']['space'], string[]>()
export function checkChemistry(game: GameState, candidate: GameState, raw: string) {
  const w = candidate.world,
    s = w.space
  if (!previousChemistry.has(s)) return
  const sites = new Set([...w.media.keys(), ...s.deposits.keys(), ...w.atmosphere.spaces.keys()])
  const affected: string[] = []
  for (const id of sites) {
    if (
      solid(w, id) ||
      Math.max(
        s.deposits.get(id)?.temp ?? -273,
        w.media.get(id)?.tempC ?? w.atmosphere.spaces.get(id)?.tempC ?? w.atmosphere.map.base.tempC,
      ) < activation
    )
      continue
    const rows = assess(candidate, id, MIX_STEP, paths).requests.filter((q) => q.batches > 0)
    if (!rows.length) continue
    const { x, y, z } = siteOf(id)
    affected.push(formatLevel(z) + ' · ' + x + ', ' + y + '　' + rows.map((q) => q.p.rule.name).join('、'))
  }
  if (!affected.length) return
  if (game.storage) saveOriginal(game.storage, SAVE_KEY + '_before_chemistry', raw)
  changes.set(s, affected)
}
export function notifyChemistry(game: GameState) {
  const sites = changes.get(game.world.space)
  if (!sites) return
  game.runtime.paused = true
  game.emit({ type: 'reaction-upgrade', sites })
  changes.delete(game.world.space)
}
