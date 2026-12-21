import type { GameState } from '@/core/types/game'
import { BAILOUT_COIN_FLOOR, BAILOUT_INTERVAL_SEC } from '@/data/balance'

export function recoverFunds(game: GameState, dt: number) {
  // Anti-softlock safety net: slowly recover +$1 every 5s when coins < $50 (non-creative mode)
  if (!game.runtime.creativeMode && game.economy.coins < BAILOUT_COIN_FLOOR) {
    game.economy.bailoutTimer += dt
    if (game.economy.bailoutTimer >= BAILOUT_INTERVAL_SEC) {
      const gain = Math.min(
        BAILOUT_COIN_FLOOR - game.economy.coins,
        Math.floor(game.economy.bailoutTimer / BAILOUT_INTERVAL_SEC),
      )
      game.economy.bailoutTimer %= BAILOUT_INTERVAL_SEC
      if (gain > 0) {
        game.economy.coins += gain
        if (game.world.hubOrigin) {
          game.emit({
            type: 'float',
            x: game.world.hubOrigin.x + 1,
            y: game.world.hubOrigin.y + 0.35,
            text: `+$${gain} 补贴`,
            color: '#38bdf8',
          })
        }
        game.emit({ type: 'hud' })
        game.emit({ type: 'save' })
      }
    }
  } else {
    game.economy.bailoutTimer = 0
  }
}
