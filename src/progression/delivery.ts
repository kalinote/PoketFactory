import type { GameState } from '@/core/types/game'
import type { Material } from '@/core/types/material'
import { ITEMS, type ItemId } from '@/data/items'
import { hasPerk } from '@/progression/contracts'
import { deliverFluidToHub, recordStageSolidDelivery } from '@/progression/stages'
import { getFluidTotal } from '@/simulation/fluid/properties'

export function deliverItem(
  game: GameState,
  itemType: ItemId,
  tx: number,
  ty: number,
  mat: Material | null = null,
) {
  if (itemType === 'package' && mat && mat.kind === 'package' && Array.isArray(mat.items)) {
    for (const inner of mat.items) {
      deliverItem(game, inner.type, tx, ty, inner.mat || null)
    }
    return
  }
  if (itemType === 'canister' && mat && mat.kind === 'canister' && mat.fluids) {
    const tot = getFluidTotal(mat.fluids)
    if (tot > 1e-4) deliverFluidToHub(game, mat.fluids, tot, tx, ty, false)
    return
  }
  const def = ITEMS[itemType]
  if (!def) return
  const cast = mat?.comp && mat.origin !== 'machined'
  const baseVal = cast && typeof mat.value === 'number' ? mat.value : def.value
  const val = cast && hasPerk(game, 'precision_mold') ? Math.round(baseVal * 1.3) : baseVal
  const col = mat && mat.color ? mat.color : def.color
  game.economy.deliveredCounts[itemType] = (game.economy.deliveredCounts[itemType] || 0) + 1
  game.economy.coins += val
  game.emit({ type: 'income', amount: val })
  game.emit({
    type: 'float',
    x: tx + 0.5,
    y: ty + 0.35,
    text: mat && mat.fullName ? `+$${val} ${mat.fullName}` : `+$${val}`,
    color: '#fbbf24',
  })
  game.emit({ type: 'spark', x: tx + 0.5, y: ty + 0.5, color: col })
  game.emit({ type: 'coin' })

  recordStageSolidDelivery(game, itemType, mat)
  game.emit({ type: 'hud' })
}
