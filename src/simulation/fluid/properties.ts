import { requiredAt } from '@/core/collections'
import type { Building, FluidVolume, Tank } from '@/core/types/building'
import type { Amounts, FluidKind } from '@/core/types/material'
import { AMBIENT_TEMP, HIGH_MAX_BAR, LOW_MAX_BAR, PIPE_CAP_L, P_ATM_BAR, TANK_CAP_L } from '@/data/balance'
import { FLUIDS, isFluidId } from '@/data/fluids'
import { P_ATM_ABS, SUBSTANCES, cToK } from '@/data/substances'
import {
  getSubstancePhase,
  getSubstancePhasePointsK,
  resolveSubstanceId,
} from '@/simulation/chemistry/substances'

// Volume fractions approximate gas mole fractions in standard litres.
export function gasResponse(map: Amounts, total: number, throttle = false) {
  let response = 0
  for (const [key, v] of Object.entries(map)) {
    const f = FLUIDS[key]
    const gamma = f?.gamma ?? 1.33
    response += (v / total) * (throttle ? (f?.jouleThomson ?? 0.3) : (gamma - 1) / gamma)
  }
  return response
}

export function getPressureTier(type: string): 'high' | 'low' | null {
  if (type === 'hp_pipe' || type === 'hp_tank') return 'high'
  if (type === 'pipe' || type === 'insulated_pipe' || type === 'valve' || type === 'tank') return 'low'
  return null
}

export function getMaxBarForType(type: string) {
  return getPressureTier(type) === 'high' ? HIGH_MAX_BAR : LOW_MAX_BAR
}

export function getFluidCap(type: string) {
  return type === 'tank' || type === 'hp_tank' ? TANK_CAP_L : PIPE_CAP_L
}

export function getGasCapSL(type: string) {
  // Max Standard Liters = geometric capL * (maxGaugeBar + 1)
  return getFluidCap(type) * (getMaxBarForType(type) + 1)
}

export function ensureFluidsMap(b: FluidVolume) {
  if (!b.fluids || typeof b.fluids !== 'object') {
    b.fluids = {}
    if (b.fluidType && b.volL > 1e-8) {
      b.fluids[b.fluidType] = b.volL
    }
  }
  return b.fluids
}

export function getFluidMapKind(fMap: Amounts) {
  for (const [k, v] of Object.entries(fMap || {})) {
    if (v > 1e-8 && FLUIDS[k]) return FLUIDS[k].kind
  }
  return null
}

export function getFluidTotal(fMap: Amounts) {
  let sum = 0
  for (const v of Object.values(fMap || {})) {
    if (v > 0) sum += v
  }
  return sum
}

export function getLiquidTotal(fMap: Amounts) {
  let sum = 0
  for (const [k, v] of Object.entries(fMap || {})) {
    if (v > 0 && FLUIDS[k] && FLUIDS[k].kind === 'liquid') sum += v
  }
  return sum
}

export function getGasTotal(fMap: Amounts) {
  let sum = 0
  for (const [k, v] of Object.entries(fMap || {})) {
    if (v > 0 && FLUIDS[k] && FLUIDS[k].kind === 'gas') sum += v
  }
  return sum
}

export function getPhaseSubMap(fMap: Amounts, kind: FluidKind) {
  const out: Amounts = {}
  for (const [k, v] of Object.entries(fMap || {})) {
    if (v > 1e-8 && FLUIDS[k] && FLUIDS[k].kind === kind) out[k] = v
  }
  return out
}

function getEffectiveFluidDensity(fluidKey: string, tempC = AMBIENT_TEMP, gaugeBar = 0) {
  const def = FLUIDS[fluidKey]
  if (!def) return 1.0
  if (def.kind === 'liquid') return def.density || 1.0
  const pAbs = Math.max(0.05, P_ATM_BAR + (Number(gaugeBar) || 0))
  const tK = Math.max(50, (Number(tempC) || AMBIENT_TEMP) + 273.15)
  return (def.density || 0.0012) * (pAbs / P_ATM_BAR) * (298.15 / tK)
}

export function getTankPortPressure(tank: Tank, dir: number, portObj: Building | null = null) {
  if (!tank) return 0
  const pObj = portObj && 'topPortMask' in portObj ? portObj : tank
  const isTop = ((pObj.topPortMask || 0) & (1 << dir)) !== 0
  const maxBar = tank._maxBar || getMaxBarForType(tank.type)
  const capL = tank._capL || TANK_CAP_L
  const gP = tank.gasPress || 0
  // A small condensate pool still drains by gravity into an empty bottom line.
  const lH = Math.max(tank.liqHead || 0, getLiquidTotal(tank.fluids) > 0.01 ? 0.02 : 0)
  if (isTop) {
    const liqFrac = getLiquidTotal(tank.fluids) / capL
    const overflow = liqFrac > 0.92 ? ((liqFrac - 0.92) / 0.08) * 0.4 : 0
    return +Math.min(maxBar, gP + overflow).toFixed(2)
  }
  return +Math.min(maxBar, gP + lH).toFixed(2)
}

export function getTankVerticalLayers(tank: Tank) {
  const fMap = ensureFluidsMap(tank)
  const tempC = tank.temp ?? AMBIENT_TEMP
  const pBar = tank.pressure || 0
  const layers: {
    id: string
    label: string
    pipeKind: FluidKind
    density: number
    map: Amounts
    total: number
    isMix: boolean
  }[] = []
  const gasItems = []
  const mixtures = new Map<string, { map: Amounts; mass: number; volume: number }>()

  for (const [k, v] of Object.entries(fMap)) {
    if (v <= 1e-8 || !FLUIDS[k]) continue
    const def = FLUIDS[k]
    const rho = getEffectiveFluidDensity(k, tempC, pBar)
    if (def.kind === 'liquid') {
      if (def.miscible) {
        const group = mixtures.get(def.miscible) ?? { map: {} as Amounts, mass: 0, volume: 0 }
        group.map[k] = v
        group.volume += v
        group.mass += rho * v
        mixtures.set(def.miscible, group)
        continue
      }
      layers.push({
        id: k,
        label: def.name,
        pipeKind: 'liquid',
        density: rho,
        map: { [k]: v },
        total: v,
        isMix: false,
      })
    } else {
      gasItems.push({ k, v, def, rho })
    }
  }

  for (const { map: aqueous, mass: aqueousMass, volume: aqueousVolume } of mixtures.values()) {
    const keys = Object.keys(aqueous)
    const mix = keys.length > 1
    const key = requiredAt(keys, 0)
    layers.push({
      id: mix ? 'solution' : key,
      label: mix ? '混合溶液' : (FLUIDS[key]?.name ?? key),
      pipeKind: 'liquid',
      density: aqueousMass / aqueousVolume,
      map: aqueous,
      total: aqueousVolume,
      isMix: mix,
    })
  }
  if (gasItems.length === 1) {
    const g = requiredAt(gasItems, 0)
    layers.push({
      id: g.k,
      label: g.def.formula,
      pipeKind: 'gas',
      density: g.rho,
      map: { [g.k]: g.v },
      total: g.v,
      isMix: false,
    })
  } else if (gasItems.length > 1) {
    // Co-evaporated vapours leave together, like the liquid solution below.
    const group = gasItems[0]?.def.flashGroup
    const binary = group && gasItems.every((g) => g.def.flashGroup === group)
    const m = binary ? 1 : tank.gasMix <= 0.05 ? 0 : tank.gasMix >= 0.95 ? 1 : tank.gasMix || 0
    if (m > 0.05) {
      const mixMap: Amounts = {}
      let mixTot = 0
      let mixMass = 0
      const mixNames = []
      for (const g of gasItems) {
        const mv = g.v * m
        if (mv > 1e-8) {
          mixMap[g.k] = mv
          mixTot += mv
          mixMass += mv * g.rho
          mixNames.push(g.def.formula)
        }
      }
      if (mixTot > 1e-8) {
        const mixRho = mixMass / mixTot
        layers.push({
          id: 'mix_gas',
          label: mixNames.join('+') + (m < 0.95 ? '混' : ''),
          pipeKind: 'gas',
          density: mixRho,
          map: mixMap,
          total: mixTot,
          isMix: true,
        })
      }
    }
    if (m < 0.95) {
      for (const g of gasItems) {
        const uv = g.v * (1 - m)
        if (uv > 1e-8) {
          layers.push({
            id: g.k,
            label: g.def.formula,
            pipeKind: 'gas',
            density: g.rho,
            map: { [g.k]: uv },
            total: uv,
            isMix: false,
          })
        }
      }
    }
  }

  // Strict buoyancy sort: lowest density floats to top (index 0), highest density sinks to bottom (last index)
  layers.sort((a, c) => (a.pipeKind === c.pipeKind ? a.density - c.density : a.pipeKind === 'gas' ? -1 : 1))
  return layers
}

export function getPrimaryFluidKey(fMap: Amounts) {
  let bestK = null,
    bestV = 0
  for (const [k, v] of Object.entries(fMap || {})) {
    if (v > bestV && FLUIDS[k]) {
      bestV = v
      bestK = k
    }
  }
  return bestK
}

export function syncLegacyFluidFields(b: FluidVolume) {
  const fMap = ensureFluidsMap(b)
  let total = 0
  let primary = null,
    bestV = 0
  for (const [k, v] of Object.entries(fMap)) {
    if (v < 1e-8 || !isFluidId(k)) {
      delete fMap[k]
      continue
    }
    total += v
    if (v > bestV) {
      bestV = v
      primary = k
    }
  }
  b.volL = total
  b.fluidType = primary
  return total
}

export function getFluidPhasePoints(fluidKey: string, gaugeBar = 0) {
  const pAbs = Math.max(0.05, P_ATM_ABS + (Number(gaugeBar) || 0))
  const ptsK = getSubstancePhasePointsK(fluidKey, pAbs)
  return {
    meltC: ptsK.meltK - 273.15,
    boilC: ptsK.boilK - 273.15,
    meltK: ptsK.meltK,
    boilK: ptsK.boilK,
    pAbs: ptsK.pAbs,
  }
}

export function getFluidMatterState(fluidKey: string, tempC: number, gaugeBar = 0) {
  const sid = resolveSubstanceId(fluidKey)
  const sDef = sid ? SUBSTANCES[sid] : null
  const fDef = FLUIDS[fluidKey]
  const pAbs = Math.max(0.05, P_ATM_ABS + (Number(gaugeBar) || 0))
  const phase = fDef?.phaseLimit ? fDef.kind : getSubstancePhase(sid || fluidKey, cToK(tempC), pAbs)
  if (phase === 'unknown') return { id: 'unknown', phase, name: '缺少物性', color: '#94a3b8' }
  if (phase === 'supercritical') return { id: 'gas', phase, name: '超临界', color: '#c084fc' }
  if (phase === 'solid')
    return { id: 'solid', phase, name: '固态', color: (sDef && sDef.color.solid) || '#cbd5e1' }
  if (phase === 'gas')
    return {
      id: 'gas',
      phase,
      name: '气态',
      color: (sDef && sDef.color.gas) || (fDef && fDef.color) || '#cbd5e1',
    }
  return {
    id: 'liquid',
    phase: 'liquid',
    name: '液态',
    color: (sDef && sDef.color.liquid) || (fDef && fDef.color) || '#38bdf8',
  }
}

export function applyPressureThermalEffect(
  fluidKey: string,
  tempC: number,
  oldGaugeBar: number,
  newGaugeBar: number,
) {
  const def = FLUIDS[fluidKey]
  if (!def) return tempC
  const dP = (newGaugeBar || 0) - (oldGaugeBar || 0)
  if (Math.abs(dP) < 1e-4) return tempC
  const oldAbs = Math.max(0.05, P_ATM_BAR + (oldGaugeBar || 0))
  const newAbs = Math.max(0.05, P_ATM_BAR + (newGaugeBar || 0))
  if (def.kind === 'gas') {
    // Adiabatic gas compression/expansion: T2 = T1 * (P2/P1)^((gamma-1)/gamma)
    const g = def.gamma || 1.33
    const tK = Math.max(1, tempC + 273.15) * Math.pow(newAbs / oldAbs, (g - 1) / g)
    return tK - 273.15
  }
  // Real liquid isentropic compression heating: dT/dP = (alpha*T)/(rho*cp) ≈ 0.0015°C/bar for 20°C water
  return tempC + dP * 0.0015
}
