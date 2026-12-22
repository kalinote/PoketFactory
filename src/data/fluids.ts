import type { FluidKind } from '@/core/types/material'
import { P_ATM_BAR, GAS_R } from './balance'
import {
  SUBSTANCES,
  specificHeat,
  type SubstanceDefinition,
  type SubstanceId,
  type TransportId,
} from './substances'

// Solution stocks preserve the solvent and solute together across a pipe,
// a save and a return to the environment. Only the specified properties
// are inherited. In particular a solution cannot boil away as pure solvent.
export interface Solution {
  name: string
  formula: string
  solvent: string
  density: number
  color: string
  darkColor: string
  absorption?: {
    gas: string
    slPerL: number
    affinity: number
    tempScale: number
    rate: number
    heat: number
  }
}
const solutions = {
  feso4: {
    name: '硫酸亚铁溶液',
    formula: 'FeSO₄(aq)',
    solvent: 'water',
    density: 1.15,
    color: '#87c6a5',
    darkColor: '#38775c',
  },
  carbonated_water: {
    name: '富碳水溶液',
    formula: 'CO₂(aq)',
    solvent: 'water',
    density: 1.007,
    color: '#22d3aa',
    darkColor: '#0f766e',
    absorption: { gas: 'co2', slPerL: 4, affinity: 0.8, tempScale: 26, rate: 0.18, heat: 12 },
  },
} satisfies Record<string, Solution>

export const SOLUTIONS: Readonly<Record<string, Solution>> = solutions
export type FluidId = TransportId | keyof typeof solutions
export interface FluidDefinition {
  substance: string
  name: string
  formula: string
  kind: FluidKind
  density: number
  cp: number
  meltC: number
  boilC: number
  dHvap: number
  gamma: number
  color: string
  darkColor: string
  defaultTemp: number
  critTempC?: number
  critPressBar?: number
  triplePBar?: number
  jouleThomson?: number
  liqDensity?: number
  liqPress25Bar?: number
  miscible?: string
  flashGroup?: string
  aqueous?: boolean
  solvent?: string
  phaseLimit?: string
}

interface PhasePair {
  id: SubstanceId
  gas: TransportId
  liquid: TransportId
  slPerL: number
}

export function saturationPressure(s: SubstanceDefinition, tempC: number) {
  if (s.triplePBar && s.tripleCurve) {
    const tempK = tempC + 273.15
    return tempK < s.meltK
      ? P_ATM_BAR * Math.exp((tempK - s.boilK) / s.tripleCurve.below)
      : s.triplePBar * Math.exp((tempK - s.meltK) / s.tripleCurve.above)
  }
  return P_ATM_BAR * Math.exp((s.dHvap / GAS_R) * (1 / s.boilK - 1 / Math.max(1, tempC + 273.15)))
}

// Build and check the read-only transport views once, never once per tick.
export function compileFluids(
  substances: Readonly<Record<string, SubstanceDefinition>>,
  mixtures: Readonly<Record<string, Solution>>,
) {
  const fluids: Record<string, FluidDefinition> = Object.create(null)
  const pairs: PhasePair[] = []
  function add(key: string, def: FluidDefinition) {
    if (!key || fluids[key]) throw new Error('流体编号冲突 ' + key)
    if (![def.cp, def.density, def.gamma].every((n) => Number.isFinite(n) && n > 0))
      throw new Error('流体物性无效 ' + key)
    fluids[key] = def
  }
  for (const [id, s] of Object.entries(substances)) {
    const phaseLimit =
      !s.liquid || !s.gas ? '仅支持单相输送' : !(s.dHvap > 0 && s.dHfus > 0) ? '缺少相变潜热' : undefined
    for (const kind of ['liquid', 'gas'] as const) {
      const form = s[kind]
      if (!form) continue
      const gas = kind === 'gas'
      const pressure = s.liquid && s.critical && s.critical.tempC > 25 ? saturationPressure(s, 25) : undefined
      add(form.key, {
        substance: id,
        kind,
        name: form.name ?? (gas ? (s.liquid ? s.name + '蒸气' : s.name) : '液态' + s.name),
        formula: form.formula ?? s.formula + (gas ? (s.gas?.key === id ? '' : '(g)') : '(l)'),
        density: gas ? (s.gasDensity ?? s.molarMass / 24465) : s.density.liquid,
        cp: specificHeat(s, kind),
        meltC: +(s.meltK - 273.15).toFixed(4),
        boilC: +(s.boilK - 273.15).toFixed(4),
        dHvap: s.dHvap,
        gamma: s.gamma,
        color: form.color ?? s.color[kind],
        darkColor: form.darkColor ?? s.stroke,
        defaultTemp: form.defaultTemp,
        critTempC: s.critical?.tempC,
        critPressBar: s.critical?.bar,
        triplePBar: s.triplePBar,
        jouleThomson: s.jouleThomson,
        liqDensity: gas && s.liquid ? s.density.liquid : undefined,
        liqPress25Bar: pressure === undefined ? undefined : +pressure.toFixed(1),
        aqueous: !gas && s.aqueous,
        miscible: gas ? undefined : s.miscible,
        flashGroup: phaseLimit ? undefined : s.flashGroup,
        phaseLimit,
      })
    }
    if (s.liquid && s.gas && !phaseLimit) {
      const slPerL = s.slPerL ?? s.density.liquid / (s.gasDensity ?? s.molarMass / 24465)
      if (!Number.isFinite(slPerL) || slPerL <= 0) throw new Error('气液换算无效 ' + id)
      pairs.push({
        id: id as SubstanceId,
        liquid: s.liquid.key as TransportId,
        gas: s.gas.key as TransportId,
        slPerL,
      })
    }
  }
  for (const [id, solution] of Object.entries(mixtures)) {
    const solvent = fluids[solution.solvent]
    const a = solution.absorption
    if (
      solvent?.kind !== 'liquid' ||
      solvent.solvent ||
      (a && (fluids[a.gas]?.kind !== 'gas' || !(a.slPerL > 0)))
    )
      throw new Error('溶液组分无效 ' + id)
    add(id, {
      ...solution,
      substance: id,
      kind: 'liquid',
      cp: solvent.cp,
      defaultTemp: solvent.defaultTemp,
      gamma: solvent.gamma,
      meltC: NaN,
      boilC: NaN,
      dHvap: 0,
      aqueous: solvent.aqueous,
      miscible: solvent.miscible,
      phaseLimit: '溶液无独立相界',
    })
  }
  return { fluids, pairs }
}

const catalog = compileFluids(SUBSTANCES, SOLUTIONS)
export const FLUIDS = catalog.fluids as Readonly<
  Record<string, FluidDefinition> & Record<FluidId, FluidDefinition>
>
export const PHASE_PAIRS: readonly PhasePair[] = catalog.pairs
export function isFluidId(value: string): value is FluidId {
  return Object.hasOwn(FLUIDS, value)
}
