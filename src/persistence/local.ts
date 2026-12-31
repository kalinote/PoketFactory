import { checkChemistry, notifyChemistry } from './reactionUpgrade'
import type { GameState, SaveStatus } from '@/core/types/game'
import { initializeWatershed } from '@/world/watershed'
import { unsupported } from '@/world/space/support'
import { applyCandidate } from './apply'
import { restoreJson } from './json/restore'
import { serializeGame } from './json/serialize'
import { SAVE_KEY } from './version'

import { saveOriginal, SPACE_BACKUP_KEY, TERRAIN_BACKUP_KEY } from './backups'
export { SPACE_BACKUP_KEY, TERRAIN_BACKUP_KEY }
const backedUp = new WeakSet<GameState['world']['space']>()

function report(game: GameState, status: SaveStatus) {
  game.runtime.saveStatus = status
  game.emit({ type: 'storage', status })
}

// A running application publishes ordinary saves at the acknowledged
// step. Detached import candidates and atomic storage probes stay synchronous.
type Boundary = (replace: boolean, sync: boolean) => boolean
const boundaries = new WeakMap<GameState, Boundary>()
export function onSaveRequest(game: GameState, handle: Boundary) {
  boundaries.set(game, handle)
  return () => boundaries.delete(game)
}
export function saveGame(game: GameState, replace = false, sync = false): boolean {
  if (boundaries.get(game)?.(replace, sync) && !sync)
    return !!game.storage && (replace || game.runtime.saveStatus !== 'protected')
  // An unreadable existing save must survive startup and subsequent autosaves.
  if (game.runtime.saveStatus === 'protected' && !replace) return false
  if (!game.storage) return false
  try {
    const space = game.world.space
    if (space.enabled && !backedUp.has(space)) {
      const old = game.storage.getItem(SAVE_KEY)
      if (old && !JSON.parse(old)?.space) saveOriginal(game.storage, SPACE_BACKUP_KEY, old)
      backedUp.add(space)
    }
    game.storage.setItem(SAVE_KEY, JSON.stringify(serializeGame(game)))
  } catch {
    report(game, 'failed')
    return false
  }
  report(game, 'ready')
  return true
}

// Replay and archive readers can request the historic world verbatim.
// Every playable entry point migrates in a detached candidate.
export function upgradeTerrain(game: GameState, candidate: GameState, original?: string) {
  if (candidate.world.space.hydrology) return
  const store = game.storage
  if (store) {
    const backup = original ?? JSON.stringify(serializeGame(candidate))
    saveOriginal(store, TERRAIN_BACKUP_KEY, backup)
  }
  initializeWatershed(candidate, 'legacy')
  if (unsupported(candidate.world) !== null) throw Error('旧厂支撑冲突，保留原档')
}

export function loadGame(game: GameState, playable = false): boolean {
  if (!game.storage) return false
  let candidate: GameState
  try {
    const raw = game.storage.getItem(SAVE_KEY)
    if (raw === null) return false
    candidate = restoreJson(raw)
    if (playable) checkChemistry(game, candidate, raw)
    if (playable && !candidate.world.space.hydrology) {
      upgradeTerrain(game, candidate, raw)
      if (!saveGame({ ...candidate, storage: game.storage })) throw Error('地形迁移空间不足')
    }
  } catch {
    report(game, 'protected')
    return false
  }
  applyCandidate(game, candidate)
  if (playable) notifyChemistry(game)
  report(game, 'ready')
  return true
}
