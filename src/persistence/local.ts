import type { GameState, SaveStatus } from '@/core/types/game'
import { applyCandidate } from './apply'
import { restoreJson } from './json/restore'
import { serializeGame } from './json/serialize'
import { SAVE_KEY } from './version'

export const SPACE_BACKUP_KEY = SAVE_KEY + '_before_space'
export const TERRAIN_BACKUP_KEY = SAVE_KEY + '_before_terrain'
const backedUp = new WeakSet<GameState['world']['space']>()

function report(game: GameState, status: SaveStatus) {
  game.runtime.saveStatus = status
  game.emit({ type: 'storage', status })
}

export function saveGame(game: GameState, replace = false): boolean {
  // An unreadable existing save must survive startup and subsequent autosaves.
  if (game.runtime.saveStatus === 'protected' && !replace) return false
  if (!game.storage) return false
  try {
    const space = game.world.space
    if (space.enabled && !backedUp.has(space)) {
      const old = game.storage.getItem(SAVE_KEY)
      if (old && !JSON.parse(old)?.space) game.storage.setItem(SPACE_BACKUP_KEY, old)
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

export function loadGame(game: GameState): boolean {
  if (!game.storage) return false
  let candidate: GameState
  try {
    const raw = game.storage.getItem(SAVE_KEY)
    if (raw === null) return false
    candidate = restoreJson(raw)
  } catch {
    report(game, 'protected')
    return false
  }
  applyCandidate(game, candidate)
  report(game, 'ready')
  return true
}
