import { trackTransfer } from './meter'
import { blocksPlanar } from '@/world/space/geometry'
import { resolveFluidSourceAcrossBridge, resolveThroughBridge } from '@/buildings/connections'
import { getTankHost } from '@/buildings/tanks'
import { intakeTier } from './feed'
import { hasIntake, isContainer, isTankBuilding } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { isPortClosed } from '@/buildings/masks'
import type { IntakeMachine } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { DX, DY, P_ATM_BAR } from '@/data/balance'
import { portLayer, sampleAir } from '../environment/air'
import { getBuildingAt, inBounds } from '@/world/grid'
import {
  getFluidTotal,
  getFluidMapKind,
  getPressureTier,
  getTankPortPressure,
  syncLegacyFluidFields,
} from './properties'
import { getDirectIntakeProxy } from './transfer'

export function outletState(
  game: GameState,
  x: number,
  y: number,
  dir: import('@/core/types/building').Direction,
) {
  const inlet = (dir + 2) % 4
  const ox = x + DX[dir],
    oy = y + DY[dir]
  const front = inBounds(ox, oy) ? getBuildingAt(game, ox, oy) : null
  const exit = front?.type === 'bridge' ? resolveThroughBridge(game, ox, oy, dir) : { b: front, x: ox, y: oy }
  const destination = exit.b?.type === 'tank_ext' ? (getTankHost(game, exit.x, exit.y)?.b ?? null) : exit.b
  const back = blocksPlanar(game.world, ox, oy, dir)
    ? Infinity
    : isTankBuilding(destination)
      ? getTankPortPressure(destination, inlet, exit.b)
      : isContainer(destination)
        ? destination.pressure
        : hasIntake(destination) && destination.inFluids && getFluidTotal(destination.inFluids) > 1e-8
          ? (destination.inPress ?? 0)
          : (!front || destination?.type === 'vent') && inBounds(exit.x, exit.y)
            ? Math.max(
                0,
                sampleAir(game, exit.x, exit.y, portLayer(game, exit.x, exit.y)).pressure - P_ATM_BAR,
              )
            : 0
  return { ox, oy, front, destination, back }
}

// Read a view of the material exposed by one inlet. A port filter can
// expose only one layer of a large tank. Debit that layer only after the
// outlet has confirmed the amount it actually accepted.
export function stagePorts(game: GameState, x: number, y: number, b: IntakeMachine) {
  const tier = intakeTier(b)
  const inlet = (b.dir + 2) % 4
  if (isPortClosed(b, inlet) || isPortClosed(b, b.dir)) return null
  const connection = resolveFluidSourceAcrossBridge(game, x, y, inlet)
  const rear = connection?.b
  const source =
    getDirectIntakeProxy(b) ??
    (rear && isContainer(rear) && (tier === 'both' || getPressureTier(rear.type) === tier) ? rear : null)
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
  const { ox, oy, front, destination, back } = outletState(game, x, y, b.dir)
  if (destination === source) return null
  function debit(amount: number) {
    if (!source || amount <= 0) return
    const fraction = Math.min(1, amount / total)
    for (const [key, v] of Object.entries(map)) {
      const left = (source.fluids[key] ?? 0) - v * fraction
      if (left < 1e-8) delete source.fluids[key]
      else source.fluids[key] = left
    }
    if (!source.isDirect) {
      trackTransfer(source, b.dir, total * fraction, kind === 'gas')
      syncLegacyFluidFields(source)
    }
  }
  return {
    source,
    map,
    total,
    kind,
    temp: source.temp,
    pressure:
      !source.isDirect && isTankBuilding(source) && connection
        ? getTankPortPressure(source, b.dir, connection.portObj)
        : source.pressure,
    back,
    ox,
    oy,
    front,
    destination,
    debit,
  }
}
