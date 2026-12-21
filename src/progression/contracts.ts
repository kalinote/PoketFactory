import { requiredAt } from '@/core/collections'
import type { GameState } from '@/core/types/game'
import { CONTRACT_POOL, ENG_PERKS, MAIN_STAGES } from '@/data/stages'

export function hasPerk(game: GameState, id: string) {
  return game.progress.activePerks.includes(id)
}

export function rollPerkChoices(game: GameState) {
  const avail = ENG_PERKS.filter((p) => !game.progress.activePerks.includes(p.id))
  if (avail.length === 0) return []
  const pool = [...avail]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(game.random() * (i + 1))
    ;[pool[i], pool[j]] = [requiredAt(pool, j), requiredAt(pool, i)]
  }
  return pool.slice(0, 3).map((p) => p.id)
}

export function pickContractTemplate(game: GameState, excludeKeys = new Set<string>()) {
  const candidates = CONTRACT_POOL.filter((c) => !excludeKeys.has(c.label))
  const srcPool = candidates.length > 0 ? candidates : CONTRACT_POOL
  const tpl = requiredAt(srcPool, Math.floor(game.random() * srcPool.length))
  return { ...tpl, id: 'ct_' + game.progress.contractSeq++ }
}

export function ensureFreeContracts(game: GameState) {
  if (game.progress.stageIndex < MAIN_STAGES.length) return
  if (!Array.isArray(game.progress.freeContracts) || game.progress.freeContracts.length < 3) {
    const used = new Set((game.progress.freeContracts || []).map((c) => c.label))
    game.progress.freeContracts = Array.isArray(game.progress.freeContracts)
      ? game.progress.freeContracts.slice(0, 3)
      : []
    while (game.progress.freeContracts.length < 3) {
      const c = pickContractTemplate(game, used)
      used.add(c.label)
      game.progress.freeContracts.push(c)
    }
  }
  if (
    game.progress.selectedContractIdx < 0 ||
    game.progress.selectedContractIdx >= game.progress.freeContracts.length
  )
    game.progress.selectedContractIdx = 0
}

export function refreshFreeContracts(game: GameState, chargeCoin = true) {
  if (chargeCoin && !game.runtime.creativeMode) {
    if (game.economy.coins < 100) {
      game.emit({ type: 'toast', message: '金币不足 $100，无法刷新合同' })
      return false
    }
    game.economy.coins -= 100
  }
  game.progress.freeContracts = []
  const used = new Set<string>()
  for (let i = 0; i < 3; i++) {
    const c = pickContractTemplate(game, used)
    used.add(c.label)
    game.progress.freeContracts.push(c)
  }
  game.progress.selectedContractIdx = 0
  game.progress.stageProg = {}
  game.emit({ type: 'save' })
  game.emit({ type: 'hud' })
  game.emit({ type: 'goals' })
  return true
}
