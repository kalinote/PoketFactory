import { resolveFluidSourceAcrossBridge, resolveThroughBridge } from '@/buildings/connections'
import { isContainer, isTankBuilding } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { isPortClosed } from '@/buildings/masks'
import type { IntakeMachine } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY } from '@/data/balance'
import { getBuildingAt, inBounds } from '@/world/grid'
import { getFluidTotal, getFluidMapKind, getPressureTier, syncLegacyFluidFields } from './properties'
import { getDirectIntakeProxy } from './transfer'

// Read a view of the material exposed by one inlet. A port filter can
// expose only one layer of a large tank. Debit that layer only after the
// outlet has confirmed the amount it actually accepted.
export function stagePorts(game: GameState, x: number, y: number, b: IntakeMachine, tier?: 'low' | 'high') {
  const inlet = (b.dir + 2) % 4
  if (isPortClosed(b, inlet) || isPortClosed(b, b.dir)) return null
  const connection = resolveFluidSourceAcrossBridge(game, x, y, inlet)
  const rear = connection?.b
  const source =
    rear && isContainer(rear) && (!tier || getPressureTier(rear.type) === tier)
      ? rear
      : getDirectIntakeProxy(b)
  if (!source) return null
  if (!source.isDirect) syncLegacyFluidFields(source)
  const map =
    !source.isDirect && connection && isTankBuilding(source)
      ? filterTankPortFluidMap(
          game,
          connection.x,
          connection.y,
          source,
          connection.portObj,
          b.dir,
          source.fluids,
        )
      : source.fluids
  const total = getFluidTotal(map)
  const kind = getFluidMapKind(map)
  if (!kind || total <= 1e-6) return null
  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  const front = inBounds(ox, oy) ? getBuildingAt(game, ox, oy) : null
  const destination = front?.type === 'bridge' ? resolveThroughBridge(game, ox, oy, b.dir).b : front
  if (destination === source) return null
  const back = destination && isContainer(destination) ? destination.pressure : 0
  function debit(amount: number) {
    if (!source || amount <= 0) return
    const fraction = Math.min(1, amount / total)
    for (const [key, v] of Object.entries(map)) {
      const left = (source.fluids[key] ?? 0) - v * fraction
      if (left < 1e-8) delete source.fluids[key]
      else source.fluids[key] = left
    }
    if (!source.isDirect) syncLegacyFluidFields(source)
  }
  return {
    map,
    total,
    kind,
    temp: source.temp,
    pressure: source.pressure,
    back,
    ox,
    oy,
    front,
    destination,
    debit,
  }
}
