import { produced } from './trialEvents'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { AirFlow } from '@/core/types/air'
import type { ReactionMeter } from '@/core/types/space'
import { EMERGENT_RULES, type ProcessRule } from '@/data/reactions'
import { ITEMS } from '@/data/items'
import { charge } from '@/data/bed'
import { stepLength } from '@/data/scale'
import { P_ATM_BAR } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { solid, liquidAt } from '@/world/space/geometry'
import { indexRules, surfacePreference } from '../chemistry/routes'
import { airStock, readAir, setAirStock, scaleMixture } from '../environment/air'
import { contactHeat, gasPressure, mixtureCapacity } from '../thermal/physics'
import { addMoles, liquidActivity, depositEnthalpy, fluidEnthalpy } from '../fluid/balance'
import { solidStock } from '../fluid/solids'
import { replaceLayer, addLiquid } from './matter'
import { account, syncMeter } from './reactionMeter'

function count(map: Amounts, key: string, n: number) {
  map[key] = (map[key] ?? 0) + n
}
const sum = (a?: Amounts | null) => Object.values(a ?? {}).reduce((n, v) => n + v, 0)

function compile(rule: ProcessRule) {
  const spec = rule.spatial!
  const solids: Amounts = {},
    output: Amounts = {},
    inputs: Amounts = {},
    products: Amounts = {}
  const charges = Object.entries(rule.solidInputs ?? {}).map(([item, n]) => {
    const c = charge(item)
    if (!c) throw Error(rule.id + ' 固体缺少形态 ' + item)
    count(solids, c.key, c.units * n)
    count(inputs, c.species, c.mol * n)
    return c
  })
  for (const item of rule.solidOutputs ?? []) {
    const c = charge(item)
    if (!c) throw Error(rule.id + ' 产物缺少形态 ' + item)
    count(output, c.key, c.units)
    count(products, c.species, c.mol)
  }
  for (const stock of [rule.gasInputs, rule.liquidInputs]) if (stock) addMoles(inputs, stock)
  for (const stock of [rule.gasOutputs, rule.liquidOutputs]) if (stock) addMoles(products, stock)
  const first = spec.basis ?? charges[0]?.species ?? Object.keys(inputs).sort()[0]
  const catalyst = spec.catalyst && charge(spec.catalyst.item)
  if (
    !first ||
    !(inputs[first]! > 0) ||
    !sum(rule.gasInputs) ||
    !sum(products) ||
    rule.isPhysical ||
    rule.machine ||
    rule.useBoilPoint ||
    rule.useMeltPoint ||
    (rule.primaryOutput && !rule.solidOutputs?.includes(rule.primaryOutput)) ||
    (charges.length && !rule.surface) ||
    (spec.catalyst && (!catalyst || !rule.catalytic)) ||
    ![
      spec.base,
      spec.catalyst?.boost ?? 0,
      ...Object.values(spec.minPartial ?? {}),
      ...Object.values(spec.minActivity ?? {}),
    ].every((n) => Number.isFinite(n) && n >= 0) ||
    ![spec.maxBar ?? 12, spec.coefficient ?? 1].every((n) => n > 0 && Number.isFinite(n)) ||
    !Number.isFinite(spec.maxTempC ?? 4000) ||
    (spec.maxTempC ?? 4000) < rule.minTempC ||
    Object.keys(spec.minPartial ?? {}).some((k) => FLUIDS[k]?.kind !== 'gas') ||
    Object.entries(spec.minActivity ?? {}).some(([k, v]) => FLUIDS[k]?.kind !== 'liquid' || v > 1)
  )
    throw Error(rule.id + ' 空间条件或计量无效')
  // Convert the complete charge to mol before normalizing stoichiometry.
  const mol = inputs[first]! / (spec.coefficient ?? 1)
  const nu: Amounts = {}
  for (const [k, n] of Object.entries(inputs)) count(nu, k, -n / mol)
  for (const [k, n] of Object.entries(products)) count(nu, k, n / mol)
  return {
    rule,
    spec,
    charges,
    anchor: charges.find((c) => c.item === rule.surface?.solid),
    solids,
    output,
    inputs,
    products,
    mol,
    nu,
    catalyst,
    first,
    volume:
      sum(rule.liquidOutputs) -
      sum(rule.liquidInputs) +
      (sum(output) ? solidStock(output, 0).liters : 0) -
      (sum(solids) ? solidStock(solids, 0).liters : 0),
  }
}
export function spatialRules(rules: readonly ProcessRule[]) {
  const selected = rules.filter((r) => r.spatial)
  indexRules(selected)
  const paths = selected.map(compile).sort((a, b) => a.rule.id.localeCompare(b.rule.id))
  for (const p of paths)
    if (p.spec.reverseOf) {
      const f = paths.find((q) => q.rule.id === p.spec.reverseOf)
      if (
        !f ||
        f.spec.reverseOf ||
        !f.rule.equilibrium ||
        !p.rule.equilibrium ||
        p.rule.equilibrium.referenceK !== f.rule.equilibrium.referenceK ||
        Math.abs(p.rule.equilibrium.logK + f.rule.equilibrium.logK) > 1e-9 ||
        Math.abs(p.rule.equilibrium.slope + f.rule.equilibrium.slope) > 1e-9 ||
        Math.abs(f.rule.heatPerBatch + p.rule.heatPerBatch) > 1e-8 ||
        [...new Set([...Object.keys(p.nu), ...Object.keys(f.nu)])].some(
          (k) => Math.abs((f.nu[k] ?? 0) * f.mol + (p.nu[k] ?? 0) * p.mol) > 1e-7,
        )
      )
        throw Error(p.rule.id + ' 逆反应计量或反应热不匹配')
    }
  return paths
}
export const paths = spatialRules(EMERGENT_RULES)
export const activation = Math.min(...paths.map((p) => p.rule.minTempC))
type Path = ReturnType<typeof compile>
type Request = { p: Path; batches: number; limits: Amounts }
export interface ReactionReading {
  id: string
  rate: number
  heat: number
  reason: string
  area: number
  temp: number
}
const last = new WeakMap<GameState['world']['space'], Map<number, ReactionReading[]>>()
export function recent(g: GameState, id: number) {
  return last.get(g.world.space)?.get(id)
}
// Inspection is derived data. Publish the last completed chemistry batch
// with its matching world version, never as a simulation input.
export function reactionReadings(g: GameState) {
  return last.get(g.world.space)
}
export function displayReadings(g: GameState, readings: Map<number, ReactionReading[]> | undefined) {
  if (readings) last.set(g.world.space, readings)
  else last.delete(g.world.space)
}
export function clearReadings(g: GameState) {
  last.get(g.world.space)?.clear()
}
function logForce(r: ProcessRule, partial: Amounts, activity: Amounts, temp: number) {
  const e = r.equilibrium
  if (!e) return 1
  let log = e.logK + e.slope * (1 / (temp + 273.15) - 1 / e.referenceK)
  for (const [orders, stock] of [
    [e.gas, partial],
    [e.liquid, activity],
  ] as const)
    for (const [k, n] of Object.entries(orders ?? {})) log -= n * Math.log(Math.max(1e-12, stock[k] ?? 0))
  const force = Math.tanh(log / 2)
  return force > e.band ? force : 0
}

export function assess(g: GameState, id: number, dt: number, rules = paths, inspect = false) {
  const s = g.world.space,
    bed = s.deposits.get(id),
    top = s.liquids.get(id)?.layers.at(-1)
  const air = readAir(g, id),
    gas = airStock(air),
    partial = scaleMixture(air.fractions, air.pressure)
  const liquid = top?.fluids ?? {},
    solids = bed?.amounts ?? {},
    act = top ? liquidActivity(liquid) : {}
  const readings: ReactionReading[] = [],
    requests: Request[] = [],
    available: Amounts = {}
  const floor = stepLength(s) ** 2
  function area(item: NonNullable<ReturnType<typeof charge>>) {
    const n = (solids[item.key] ?? 0) / item.units
    return bed && !top && air.volumeL > 0
      ? Math.min((floor * n * item.liters) / bed.liters, item.area * n ** (2 / 3))
      : 0
  }
  for (const p of rules) {
    const { rule: r, spec, charges } = p
    const surface = r.surface
    const wet = !!(r.contact || r.liquidInputs || spec.minActivity)
    const a = surface ? Math.min(...charges.map(area)) : wet ? (top ? floor : 0) : 1
    const temp = Math.min(air.temp, surface && bed ? bed.temp : Infinity, wet && top ? top.temp : Infinity)
    const row = { id: r.id, rate: 0, heat: 0, reason: '', area: a, temp }
    if (!inspect && !charges.some((c) => solids[c.key]) && !Object.keys(r.gasInputs!).some((k) => gas[k]))
      continue
    readings.push(row)
    const missing = charges.find((c) => !solids[c.key])
    const absent = Object.keys(r.gasInputs!).find((k) => !(gas[k]! > 0))
    const lacking = Object.keys(r.liquidInputs ?? {}).find((k) => !(liquid[k]! > 0))
    const cat = p.catalyst ? area(p.catalyst) : 0
    const cap = spec.maxBar ?? 12
    const rate = spec.base + (spec.catalyst ? spec.catalyst.boost * Math.min(1, cat / 0.02) : 0)
    if (missing) row.reason = '料床缺' + ITEMS[missing.item].name
    else if (surface && !a) row.reason = '料床被覆盖 · 排液露出表面'
    else if (absent) row.reason = '缺少' + FLUIDS[absent]!.name + ' · 检查进气'
    else if (lacking) row.reason = '液面缺' + FLUIDS[lacking]!.name
    else if (!a || (r.contact && ((liquid[r.contact.medium] ?? 0) < r.contact.minL || a < r.contact.minArea)))
      row.reason = '接触介质或面积不足'
    else if (!rate)
      row.reason = spec.catalyst
        ? '需要暴露的' + ITEMS[spec.catalyst.item]!.name + '催化面'
        : '未配置基础速率'
    else if (temp < r.minTempC) row.reason = '预热至 ' + r.minTempC + ' °C'
    else if (temp > (spec.maxTempC ?? 4000)) row.reason = '超过反应温区'
    else if (air.pressure - P_ATM_BAR < (r.minPressBar ?? -Infinity)) row.reason = '压力不足'
    else if (air.pressure >= cap) row.reason = '背压过高 · 检查出气口'
    else if (Object.entries(spec.minPartial ?? {}).some(([k, n]) => (partial[k] ?? 0) < n))
      row.reason = '反应物分压不足'
    else if (Object.entries(spec.minActivity ?? {}).some(([k, n]) => (act[k] ?? 0) < n))
      row.reason = '液相活度不足'
    else if (Object.entries(r.maxGasIn ?? {}).some(([k, n]) => (gas[k] ?? 0) >= n))
      row.reason = '抑制气体过量'
    if (row.reason) continue
    const force = logForce(r, partial, act, temp)
    if (!force) {
      row.reason = '平衡或反向驱动'
      continue
    }
    const limits: Amounts = {}
    function need(k: string, n: number, have: number) {
      if (n > 0) {
        limits[k] = n
        available[k] = Math.min(available[k] ?? Infinity, Math.max(0, have))
      }
    }
    let contact = 1
    for (const [k, n] of Object.entries(r.gasInputs!)) {
      need('g' + k, n, gas[k]!)
      contact = Math.min(contact, Math.sqrt((partial[k] ?? 0) / 0.1))
    }
    for (const [k, n] of Object.entries(p.solids)) need('s' + k, n, solids[k]!)
    for (const [k, n] of Object.entries(r.liquidInputs ?? {})) {
      need('l' + k, n, liquid[k]!)
      contact *= act[k] ?? 0
    }
    if (surface) {
      const pressure = partial[surface.gas]!
      contact *=
        ((Math.min(1, a / 0.02) * pressure) / (surface.halfPressure + pressure)) *
        surfacePreference(r, gas, (solids[p.anchor!.key] ?? 0) / p.anchor!.units, temp)
      need('area' + surface.solid, r.duration, dt * rate * Math.min(1, a / 0.02))
    }
    if (cat && p.catalyst) need('cat' + p.catalyst.key, r.duration, dt * rate)
    need('heat', -r.heatPerBatch, air.capacity * (air.temp - r.minTempC))
    const room = air.volumeL * (1 - air.pressure / cap)
    need('space', p.volume + gasPressure(sum(r.gasOutputs) - sum(r.gasInputs), 1, air.temp) / cap, room)
    let batches = (dt * contact * rate * force) / r.duration
    // Do not jump over equilibrium for a nearly empty compartment.
    if (r.equilibrium) {
      const drive = (v: number) => {
        const future = { ...partial }
        for (const [stock, sign] of [
          [r.gasInputs, -1],
          [r.gasOutputs, 1],
        ] as const)
          for (const [k, n] of Object.entries(stock ?? {}))
            count(future, k, (sign * n * v * air.pressure) / air.amountSL)
        return logForce(r, future, act, temp)
      }
      if (!drive(batches)) {
        let lo = 0,
          hi = batches
        for (let i = 0; i < 26; i++) {
          const x = (hi + lo) / 2
          if (drive(x)) lo = x
          else hi = x
        }
        batches = lo
      }
    }
    requests.push({ p, batches, limits })
  }
  const demand: Amounts = {}
  for (const q of requests) for (const [k, n] of Object.entries(q.limits)) count(demand, k, q.batches * n)
  for (const q of requests) {
    let fraction = 1,
      limit = ''
    for (const key in q.limits) {
      const x = available[key]! / demand[key]!
      if (x < fraction) {
        fraction = x
        limit = key
      }
    }
    q.batches *= fraction
    const row = readings.find((r) => r.id === q.p.rule.id)!
    if (limit)
      row.reason =
        limit === 'heat' ? '供热不足' : limit === 'space' ? '背压过高 · 检查出口' : '原料或接触受限'
  }
  return { requests, readings, air, gas, solids, top, bed }
}

// The reference heat is defined per batch at the local reaction temperature.
// Carry the reacted material at that temperature, then apply heat once to
// the new gas parcel. The bed and liquid exchange heat by contact.
export function reactCell(g: GameState, id: number, dt: number, flow?: AirFlow, rules = paths) {
  const s = g.world.space
  if (!(dt > 0) || solid(g.world, id)) return []
  if (s.chemistry?.cell === id) syncMeter(g)
  const bed = s.deposits.get(id)
  if (bed && !liquidAt(s, id)) {
    const air = readAir(g, id)
    if (air.capacity > 0 && bed.temp !== air.temp) {
      const q = contactHeat(
        bed.temp - air.temp,
        bed.capacity,
        air.capacity,
        Math.min(air.capacity, bed.capacity) * 0.8,
        dt,
      )
      bed.temp -= q / bed.capacity
      setAirStock(g, id, airStock(air), air.temp + q / air.capacity)
    }
  }
  const { requests, readings, air, gas, solids, top } = assess(g, id, dt, rules)
  if (readings.length) {
    let map = last.get(s)
    if (!map) last.set(s, (map = new Map()))
    map.set(id, readings)
  }
  if (!requests.length) return readings
  const dg: Amounts = {},
    ds: Amounts = {},
    dl: Amounts = {},
    products: Amounts = {}
  let heat = 0,
    volume = 0,
    max = Infinity,
    min = -273
  for (const { p, batches } of requests) {
    if (!batches) continue
    const r = p.rule
    function apply(to: Amounts, from: Amounts | null | undefined, sign: number) {
      for (const [k, n] of Object.entries(from ?? {})) count(to, k, sign * n * batches)
    }
    apply(dg, r.gasInputs, -1)
    apply(dg, r.gasOutputs, 1)
    apply(ds, p.solids, -1)
    apply(ds, p.output, 1)
    apply(dl, r.liquidInputs, -1)
    apply(products, r.liquidOutputs, 1)
    heat += batches * r.heatPerBatch
    volume += batches * p.volume
    max = Math.min(max, p.spec.maxBar ?? 12)
    if (r.heatPerBatch < 0) min = Math.max(min, r.minTempC)
  }
  if (!Object.keys(dg).length) return readings
  const commit = (stock: Amounts, diff: Amounts, scale: number) => {
    const out = { ...stock }
    for (const [k, n] of Object.entries(diff)) {
      count(out, k, n * scale)
      if (out[k]! <= 0) delete out[k]
    }
    return out
  }
  const project = (scale: number) => {
    const stock = commit(gas, dg, scale),
      cap = mixtureCapacity(stock),
      free = air.volumeL - volume * scale
    const temp = air.temp + (heat * scale) / cap
    return {
      stock,
      temp,
      ok: free > 0 && cap > 0 && temp >= min && temp <= 4000 && gasPressure(sum(stock), free, temp) <= max,
    }
  }
  let scale = 1
  if (!project(1).ok) {
    let lo = 0,
      hi = 1
    for (let i = 0; i < 32; i++) {
      const x = (lo + hi) / 2
      if (project(x).ok) lo = x
      else hi = x
    }
    scale = lo
  }
  const result = project(scale)
  for (const { p, batches } of requests) {
    const r = p.rule,
      row = readings.find((a) => a.id === r.id)!
    const extent = batches * scale * p.mol
    if (scale < 1 && batches) row.reason = heat < 0 ? '可用热量不足' : '升温或背压受限'
    if (!extent) continue
    row.heat = (extent * r.heatPerBatch) / p.mol
    row.rate = extent / dt
    if (s.projects?.length)
      for (const [key, n] of Object.entries(p.nu)) produced(s, id, key, n * extent, p.spec.reverseOf ?? r.id)
    if (s.chemistry?.cell === id) {
      const key = p.spec.reverseOf ?? r.id
      const forward = rules.find((a) => a.rule.id === key)!
      count(s.chemistry.net, key, p.spec.reverseOf ? -batches * scale * forward.mol : extent)
      count(s.chemistry.heat, key, row.heat)
      // Report the reference-state change independently from the signed
      // reaction heat. Phase offsets already belong to the parcel enthalpy.
      const solidH = (a: Amounts) => (sum(a) ? depositEnthalpy(solidStock(a, bed?.temp ?? air.temp)) : 0)
      const reference =
        fluidEnthalpy(r.gasOutputs ?? {}, air.temp) -
        fluidEnthalpy(r.gasInputs ?? {}, air.temp) +
        fluidEnthalpy(r.liquidOutputs ?? {}, air.temp) -
        fluidEnthalpy(r.liquidInputs ?? {}, top?.temp ?? air.temp) +
        solidH(p.output) -
        solidH(p.solids)
      count(s.chemistry.reference, key, batches * scale * reference)
      account(s, id, p.nu, extent, true)
    }
    if (flow && !flow.reaction) flow.reaction = r.id
  }
  if (scale > 0) {
    if (flow) flow.heat = heat * scale
    setAirStock(g, id, result.stock, result.temp)
    if (Object.keys(ds).length) {
      const left = commit(solids, ds, scale)
      if (Object.keys(left).length) s.deposits.set(id, solidStock(left, bed?.temp ?? air.temp))
      else s.deposits.delete(id)
    }
    if (top && Object.keys(dl).length) replaceLayer(s, id, top, commit(top.fluids, dl, scale), top.temp)
    if (Object.keys(products).length) addLiquid(s, id, products, air.temp, scale)
  }
  return readings
}

export function conversion(m: ReactionMeter, p: Path, key = p.first, target = Object.keys(p.products)[0]!) {
  const extent = m.net[p.rule.id] ?? 0
  const supply = (m.initial[key] ?? 0) + (m.feed[key] ?? 0)
  const used = -(p.nu[key] ?? 0) * extent
  const made = (p.nu[target] ?? 0) * extent
  return {
    extent,
    supply,
    used,
    made,
    conversion: supply > 0 ? used / supply : null,
    yield: supply > 0 && p.nu[target] ? (made * (-p.nu[key]! / p.nu[target])) / supply : null,
    left: m.stock[key] ?? 0,
    lost: m.lost[key] ?? 0,
    heat: m.heat[p.rule.id] ?? 0,
  }
}
