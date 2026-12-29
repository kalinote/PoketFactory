import type { FluidKind } from '@/core/types/material'
import { P_ATM_BAR, GAS_R } from './balance'
import {
  SUBSTANCES,
  SUBSTANCE_ALIASES,
  specificHeat,
  type SubstanceDefinition,
  type SubstanceId,
  type TransportId,
} from './substances'

import { SOLUTIONS, type Solution, type SolutionId } from './solutions'
export { SOLUTIONS, type Solution } from './solutions'
export type FluidId = TransportId | SolutionId
export interface FluidDefinition {
  substance: string
  shortName?: string
  name: string
  formula: string
  kind: FluidKind
  density: number
  cp: number
  viscosity: number
  conductivity: number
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
  electrolyte?: SubstanceDefinition['electrolyte']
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
  for (const [key, solution] of Object.entries(mixtures)) {
    const sizes = solution.precipitation?.particles
    if (
      sizes &&
      (!sizes.length ||
        sizes.some(([d, f]) => !(d >= 1 && d <= 10000 && f > 0 && Number.isFinite(f))) ||
        Math.abs(sizes.reduce((n, a) => n + a[1], 0) - 1) > 1e-8)
    )
      throw Error(key + ' 颗粒粒径或质量分数无效')
  }
  const fluids: Record<string, FluidDefinition> = Object.create(null)
  const absorptionPairs = new Set<string>()
  const color = /^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{6})$/
  // Canvas gradients append an alpha byte, so expand shorthand once at registration.
  const fullColor = (value: string) =>
    value.length === 4
      ? '#' +
        value
          .slice(1)
          .split('')
          .map((c) => c + c)
          .join('')
      : value
  const pairs: PhasePair[] = []
  function add(key: string, def: FluidDefinition) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(key) || Object.hasOwn(Object.prototype, key) || fluids[key])
      throw new Error('流体编号冲突 ' + key)
    if (
      ![def.cp, def.density, def.gamma, def.viscosity, def.conductivity].every(
        (n) => Number.isFinite(n) && n > 0,
      )
    )
      throw new Error('流体物性无效 ' + key)
    if (!color.test(def.color) || !color.test(def.darkColor))
      throw Error('物质颜色无效 ' + key + ' color (#RGB / #RRGGBB)')
    if (!def.name.trim() || !def.formula.trim()) throw Error(key + ' 名称或化学式缺失')
    fluids[key] = { ...def, color: fullColor(def.color), darkColor: fullColor(def.darkColor) }
  }
  for (const [id, s] of Object.entries(substances)) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id) || Object.hasOwn(Object.prototype, id))
      throw Error('物质编号无效 ' + id)
    const positive = (field: string, n: number | undefined) => {
      if (!(n && n > 0 && Number.isFinite(n))) throw Error(id + ' 物性无效 ' + field + ' 应为正有限数')
    }
    positive('molarMass (g/mol)', s.molarMass)
    if (!s.name?.trim() || !s.formula?.trim()) throw Error(id + ' 缺少物质名称或化学式')
    if (s.gas) {
      positive('cp.gas (J/mol/K)', s.cp?.gas)
      positive('gasConductivity (W/m/K)', s.gasConductivity)
      if (!(s.gamma >= 1 && Number.isFinite(s.gamma))) throw Error(id + ' 物性无效 gamma 应 ≥ 1')
      if (s.gasDensity !== undefined) positive('gasDensity (g/cm³)', s.gasDensity)
      if (s.jouleThomson !== undefined && !Number.isFinite(s.jouleThomson))
        throw Error(id + ' 物性无效 jouleThomson (K/bar)')
    }
    if (s.tripleCurve) {
      positive('triplePBar (bar)', s.triplePBar)
      positive('tripleCurve.below (K)', s.tripleCurve.below)
      positive('tripleCurve.above (K)', s.tripleCurve.above)
    }
    if (s.critical) {
      positive('critical.bar (bar)', s.critical.bar)
      if (
        !Number.isFinite(s.critical.tempC) ||
        s.critical.tempC + 273.15 <= Math.max(s.meltK, s.boilK) ||
        s.critical.bar <= (s.triplePBar ?? 0)
      )
        throw Error(id + ' 临界点与相界冲突 critical (℃, bar)')
    }
    if (s.meltSlope !== undefined && !Number.isFinite(s.meltSlope))
      throw Error(id + ' 物性无效 meltSlope (K/bar)')
    if (s.dissolved?.precipitation && !s.liquid) {
      positive('density.solid (g/cm³)', s.density.solid)
      positive('cp.solid (J/mol/K)', s.cp.solid)
      positive('solidProps.conductivity (相对值)', s.solidProps?.conductivity)
      if (!color.test(s.color?.solid)) throw Error(id + ' color.solid (#RGB / #RRGGBB) 无效')
    }
    if (s.liquid) {
      positive('density.liquid (g/cm³)', s.density?.liquid)
      positive('cp.liquid (J/mol/K)', s.cp?.liquid)
      positive('solidProps.conductivity (相对值)', s.solidProps?.conductivity)
      if (!color.test(s.color?.solid)) throw Error(id + ' color.solid (#RGB / #RRGGBB) 无效')
      if (s.miscible !== undefined && !s.miscible.trim()) throw Error(id + ' miscible 互溶组不能为空')
      positive('viscosity (mPa·s)', s.viscosity)
      positive('liquidConductivity (W/m/K)', s.liquidConductivity)
      positive('meltK (K)', s.meltK)
      positive('dHfus (J/mol)', s.dHfus)
      positive('cp.solid (J/mol/K)', s.cp.solid)
      positive('density.solid (g/cm³)', s.density.solid)
      if (s.gas) {
        if (!(s.boilK > 0 && Number.isFinite(s.boilK)) || (!s.tripleCurve && s.boilK <= s.meltK))
          throw Error('相界温度无效 ' + id + ' boilK (K)')
        if (s.vaporExchange !== false || s.dHvap !== 0) positive('dHvap (J/mol)', s.dHvap)
      }
      if (s.triplePBar !== undefined) positive('triplePBar (bar)', s.triplePBar)
    }
    const phaseLimit = !s.liquid
      ? '仅支持气体单相输送'
      : !s.gas
        ? '支持固液转换，未声明气相'
        : s.vaporExchange === false
          ? '未启用汽化潜热模型'
          : undefined
    for (const kind of ['liquid', 'gas'] as const) {
      const form = s[kind]
      if (!form) continue
      const gas = kind === 'gas'
      const upper = gas ? 4000 : 10000
      if (!Number.isFinite(form.defaultTemp) || form.defaultTemp < -273 || form.defaultTemp > upper)
        throw Error(id + ' ' + kind + '.defaultTemp (℃) 应在 −273 到 ' + upper + ' 之间')
      const pressure = s.liquid && s.critical && s.critical.tempC > 25 ? saturationPressure(s, 25) : undefined
      add(form.key, {
        substance: id,
        shortName: form.shortName,
        kind,
        name: form.name ?? (gas ? (s.liquid ? s.name + '蒸气' : s.name) : '液态' + s.name),
        formula: form.formula ?? s.formula + (gas ? (s.gas?.key === id ? '' : '(g)') : '(l)'),
        density: gas ? (s.gasDensity ?? s.molarMass / 24465) : s.density.liquid,
        cp: specificHeat(s, kind),
        viscosity: gas ? 1 : s.viscosity!,
        conductivity: gas ? s.gasConductivity! : s.liquidConductivity!,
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
        electrolyte: gas ? undefined : s.electrolyte,
        miscible: gas ? undefined : s.miscible,
        flashGroup: phaseLimit ? undefined : (s.miscible ?? s.flashGroup),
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
    if (Object.hasOwn(SUBSTANCE_ALIASES, id) || Object.hasOwn(substances, id))
      throw Error('溶液与物质别名冲突 ' + id)
    const solvent = fluids[solution.solvent]
    const a = solution.absorption
    const salt = solution.precipitation
    if (!(Number.isFinite(solution.density) && solution.density > 0))
      throw Error(id + ' 溶液 density (g/cm³) 应为正有限数')
    if (!salt && !a) throw Error('溶液缺少溶解或吸收参数 ' + id)
    if (solution.solute && !substances[solution.solute]) throw Error('溶液溶质无效 ' + id)
    if (salt && solution.solute && substances[solution.solute]!.molarMass !== salt.molarMass)
      throw Error('溶液溶质摩尔质量冲突 ' + id)
    if (a) {
      if (solution.solute && fluids[a.gas]?.substance !== solution.solute)
        throw Error(id + ' absorption.gas 引用了其他物质')
      const pair = JSON.stringify([solution.solvent, a.gas])
      if (absorptionPairs.has(pair)) throw Error('气体吸收关系冲突 ' + id)
      absorptionPairs.add(pair)
    }
    if (salt) {
      if (solution.solute && !(substances[solution.solute]!.solidProps?.conductivity > 0))
        throw Error(id + ' precipitation 缺少固体导热参数')
      const limit = solution.density / (solvent?.density ?? 1) / salt.solventL - 1
      if (
        !solvent ||
        a ||
        !(salt.solventL > 0 && salt.solventL < 1 && limit > 0) ||
        !(salt.molarMass > 0 && Number.isFinite(salt.molarMass) && Number.isFinite(salt.heat)) ||
        !salt.solubility.length ||
        salt.solubility.some(
          ([t, n], i) =>
            !Number.isFinite(t) ||
            t < -273 ||
            !(n >= 0 && n <= limit + 1e-8) ||
            (i > 0 && t <= salt.solubility[i - 1]![0]),
        )
      )
        throw Error('溶液浓度或溶解度无效 ' + id)
    }
    if (
      solvent?.kind !== 'liquid' ||
      solvent.solvent ||
      (a &&
        (fluids[a.gas]?.kind !== 'gas' ||
          ![a.slPerL, a.affinity, a.tempScale, a.rate].every((n) => Number.isFinite(n) && n > 0) ||
          !Number.isFinite(a.heat)))
    )
      throw new Error('溶液组分无效 ' + id)
    // An independently configured dry crystal contributes its own heat
    // capacity. Use the same datum whether it is dissolved or precipitated.
    const crystal = solution.solute && salt ? substances[solution.solute] : undefined
    let cp = solvent.cp
    if (crystal && salt) {
      const mass = salt.solventL * solvent.density
      cp =
        (mass * solvent.cp + ((solution.density - mass) * crystal.cp.solid) / crystal.molarMass) /
        solution.density
    }
    add(id, {
      ...solution,
      substance: id,
      kind: 'liquid',
      cp,
      viscosity: solvent.viscosity,
      conductivity: solvent.conductivity,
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
// Gas pickers and environment probes share the compiled phase catalog.
export const LIQUID_KEYS = Object.keys(FLUIDS).filter((k) => FLUIDS[k]?.kind === 'liquid')
export const GAS_KEYS = Object.keys(FLUIDS).filter((k) => FLUIDS[k]?.kind === 'gas')
export const PHASE_PAIRS: readonly PhasePair[] = catalog.pairs
export function isFluidId(value: string): value is FluidId {
  return Object.hasOwn(FLUIDS, value)
}
