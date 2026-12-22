import { beginThermalStep, reactorCapacity } from './process'
import { getChamberHost, getChamberStats } from '@/buildings/chambers'
import { isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { getTankHost, getTankStats } from '@/buildings/tanks'
import type { Building, Chamber, Conduit, Container, Position } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { getFluidTotal, getPrimaryFluidKey } from '@/simulation/fluid/properties'

type ThermalBody = Chamber | Container | Conduit | Building<'cell' | 'caster'>

export interface ThermalNode extends Position {
  id: number
  kind: 'hp' | 'hx' | 'smelter' | 'fluid' | 'cell' | 'caster'
  cap: number
  getT: () => number
  setT: (temp: number) => void
  incoming: number
  outgoing: number
  bestInFlux: number
  bestInDir: number
  bestOutFlux: number
  bestOutDir: number
}

function fluidCapacity(b: Container) {
  const material = FLUIDS[getPrimaryFluidKey(b.fluids) || 'water'] || FLUIDS.water
  const massG = b.volL * 1000 * material.density
  return Math.max(40, Math.min(800, massG * (material.cp || 1) * 0.18))
}

// Capacity is fixed on first contact this tick. Temperatures stay live across all four substeps.
export function createThermalNodes(game: GameState) {
  const nodes = new Map<Building, ThermalNode>()

  function register(b: ThermalBody, x: number, y: number, kind: ThermalNode['kind'], cap: number) {
    const existing = nodes.get(b)
    if (existing) return existing
    const node: ThermalNode = {
      id: nodes.size + 1,
      x,
      y,
      kind,
      cap,
      getT: () => (isChamber(b) ? b.chamberTemp : b.temp) ?? AMBIENT_TEMP,
      setT: (temp) => {
        if (isChamber(b)) b.chamberTemp = temp
        else b.temp = temp
      },
      incoming: 0,
      outgoing: 0,
      bestInFlux: 0,
      bestInDir: -1,
      bestOutFlux: 0,
      bestOutDir: -1,
    }
    nodes.set(b, node)
    return node
  }

  function resolve(x: number, y: number, b: Building): ThermalNode | null {
    // Extension tiles share the host's identity and cannot become separate heat reservoirs.
    if (b.type === 'chamber_ext' || b.type === 'tank_ext') {
      const host = b.type === 'chamber_ext' ? getChamberHost(game, x, y) : getTankHost(game, x, y)
      return host && resolve(host.x, host.y, host.b)
    }
    if (isChamber(b) || isTankBuilding(b)) {
      const cap =
        b.thermal?.capacity ??
        reactorCapacity(
          b,
          isChamber(b) ? getChamberStats(game, x, y).extCount : getTankStats(game, x, y).extCount,
        )
      if (!b.thermal) beginThermalStep(b, cap)
      return register(b, x, y, isChamber(b) ? 'smelter' : 'fluid', cap)
    }
    if (isContainer(b)) {
      if (b.volL > 0.05) return register(b, x, y, 'fluid', fluidCapacity(b))
      return null
    }
    switch (b.type) {
      case 'heat_pipe':
        return register(b, x, y, 'hp', 85)
      case 'heat_exchanger':
        return register(b, x, y, 'hx', 180 + getFluidTotal(b.fluids) * 35)
      case 'cell':
        return register(b, x, y, 'cell', 240)
      case 'caster':
        return register(b, x, y, 'caster', 260)
      default:
        return null
    }
  }

  return { nodes, resolve }
}
