import type { GameState, SaveStatus } from '@/core/types/game'
import { applyCandidate } from './apply'
import { restoreJson } from './json/restore'
import { serializeGame } from './json/serialize'
import { SAVE_KEY } from './version'

function report(game: GameState, status: SaveStatus) {
  game.runtime.saveStatus = status
  game.emit({ type: 'storage', status })
}

export function saveGame(game: GameState, replace = false): boolean {
  // An unreadable existing save must survive startup and subsequent autosaves.
  if (game.runtime.saveStatus === 'protected' && !replace) return false
  if (!game.storage) return false
  try {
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
