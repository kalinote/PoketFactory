import type { Building, EnergyReading } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { cellLimits, couples, storagePaths, chargeStage, type StoragePath } from '@/data/electrochem'
import { CELL_MAX_KW } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { namedSystem } from '@/data/reactions'
import { hasPerk } from '@/progression/contracts'
import { getFluidTotal } from '../fluid/properties'
import { addStock, plateWear, setPlateWear } from '../chemistry/inventory'
import { selectDischarge, terminal, electricalReading, externalDrive, type Discharge } from './circuit'

type Cell = Building<'cell'>
type Plates = StoragePath['charged']
export interface CellResult extends Partial<EnergyReading> {
  system?: { id: string; name: string; equation: string }
  storage?: boolean
  tag: string
}
const count = (b: Cell, p: Plates) =>
  Math.min(b.anode.filter((s) => s.type === p[0]).length, b.cathode.filter((s) => s.type === p[1]).length)
function convert(b: Cell, from: Plates, to: Plates) {
  const a = b.anode.find((s) => s.type === from[0]),
    c = b.cathode.find((s) => s.type === from[1])
  if (!a || !c) throw new Error('电极不足')
  a.type = to[0]
  c.type = to[1]
}
export function installedStorage(b: Cell) {
  return storagePaths.find((s) => count(b, s.charged) || count(b, s.spent))
}

// The three switch positions represent a constant test load (legacy
// factories), dispatch to the grid deficit only, or an open circuit.
function loadBudget(game: GameState, b: Cell) {
  if (b.circuit === 'open') return 0
  if (b.circuit !== 'grid') return Infinity
  const net = game.world.powerState.networks[b.netId]
  if (!net) return 0
  // Use the same pre-tick snapshot for all cells. Reading the output of an
  // already updated neighbour here would favour later cells on the grid.
  return Math.max(0, net.baseDemand - (net.baseSupply - net.dispatchKW)) / Math.max(1, net.dispatchCount)
}

function storage(game: GameState, b: Cell, dt: number, mult: number, path: StoragePath): CellResult {
  const { pair, charged, spent } = path
  const system = namedSystem(pair) ?? {
    id: pair.negative.id + '_' + pair.positive.id,
    name: pair.negative.label + ' / ' + pair.positive.label + '蓄电池',
    equation: charged.join(' + ') + ' ⇌ ' + spent.join(' + '),
  }
  const full = count(b, charged),
    empty = count(b, spent),
    total = full + empty
  const progress = Math.min(full, Math.max(-empty, b.pbRxnProg - b.pbChargeProg))
  const remaining = full - progress
  b.socPct = Math.round((100 * remaining) / total)
  const net = game.world.powerState.networks[b.netId]
  const surplus = (net?.baseSupply ?? 0) - (net?.baseDemand ?? 0)
  const charge = b.cellMode === 'charge' || (b.cellMode === 'auto' && surplus > 5)
  const discharge = b.cellMode === 'discharge' || (b.cellMode === 'auto' && surplus < -1)
  const idle = (tag: string) => ({
    system,
    storage: true,
    tag,
    electrical: electricalReading(pair, pair.openV, 0),
  })
  if (b.circuit === 'open') return idle('开路 · 电流为零')
  if (!charge && !discharge) return idle('蓄电待机 · 监测电网')
  // Exclude demonstration loads and cells wired for the opposite direction.
  const share = Math.max(
    1,
    net?.nodes.filter(({ b: other }) => {
      if (other.type !== 'cell' || other.circuit === 'open' || other.cellMode === 'electrolysis') return false
      if (!other.legacy && other.circuit === 'rated') return false
      if (other.cellMode !== 'auto' && other.cellMode !== (charge ? 'charge' : 'discharge')) return false
      const installed = installedStorage(other)
      if (!installed) return false
      const moved = other.pbRxnProg - other.pbChargeProg
      return (charge ? count(other, installed.spent) + moved : count(other, installed.charged) - moved) > 1e-8
    }).length ?? 1,
  )
  const available = charge ? total - remaining : remaining
  if (available < 1e-8) return idle(charge ? '已充满' : '已放空')
  const voltage = charge ? (b.biasV ?? chargeStage.volts) : terminal(pair).terminalV
  const drive = charge ? externalDrive(pair, voltage, chargeStage.headroom) : 1
  if (!drive) return idle('充电电压不足')
  const nominal = voltage * (charge ? chargeStage.maxKA : pair.donor.currentKA)
  const request = charge
    ? (Math.max(0, surplus) * (b.cellMode === 'auto' ? 0.9 : 1)) / share
    : b.cellMode === 'auto' || b.circuit === 'grid'
      ? Math.max(0, -surplus / share)
      : Infinity
  const budget = Math.min(
    nominal * mult * drive,
    request,
    charge ? chargeStage.volts * chargeStage.maxKA : CELL_MAX_KW,
  )
  if (budget <= 0) return idle(charge ? '等待电网余电' : '等待电网负载')
  const seconds = charge ? chargeStage.seconds : pair.electrons / pair.donor.electronRate
  let step = Math.min(available, (dt * budget) / (seconds * nominal))
  let displacement = 0
  for (const [key, n] of Object.entries(pair.change)) {
    const q = charge ? -n : n
    if (q < 0) {
      const supply = b.electrolyte[key] ?? 0
      if (!supply) return idle('缺少' + FLUIDS[key]?.name)
      step = Math.min(step, supply / -q)
    }
    displacement += q
  }
  if (displacement > 0)
    step = Math.min(step, Math.max(0, cellLimits.liquid - getFluidTotal(b.electrolyte)) / displacement)
  if (step < 1e-10) return idle('电解液槽已满')
  const delta = charge ? -step : step
  addStock(b.electrolyte, pair.change, delta)
  let next = progress + delta
  while (next >= 1 - 1e-9) {
    convert(b, charged, spent)
    next--
  }
  while (next <= -1 + 1e-9) {
    convert(b, spent, charged)
    next++
  }
  if (Math.abs(next) < 1e-9) next = 0
  b.pbRxnProg = Math.max(0, next)
  b.pbChargeProg = Math.max(0, -next)
  b.socPct = Math.round((100 * (remaining - delta)) / total)
  const power = ((step * seconds) / dt) * nominal
  const electrical = electricalReading(pair, voltage, power, charge)
  const products: Amounts = {}
  for (const [key, n] of Object.entries(pair.change)) if (n * delta > 0) products[key] = (n * delta) / dt
  return {
    system,
    storage: true,
    tag: system.name + (charge ? '充电' : '放电'),
    drawKW: charge ? power : 0,
    generationKW: charge ? 0 : power,
    heatKW: electrical.lossV * electrical.currentKA,
    products,
    electrical,
  }
}

// Descriptive aliases for existing tutorials and save IDs. No pair in
// this table is needed for a reaction to be discovered or to run.
function describe(d: Discharge) {
  const { negative, positive } = d.pair
  const id = negative.id + '_' + positive.id
  const known = namedSystem(d.pair, d.collector)
  if (known) return known
  const side = (sign: number) =>
    Object.entries(d.pair.change)
      .filter(([, v]) => v * sign > 0)
      .map(([key]) => FLUIDS[key]?.formula ?? key)
      .join(' + ')
  return {
    id,
    name: negative.label + ' / ' + positive.label + '电池',
    equation: (d.pair.donor.plate ? negative.label + ' + ' : '') + side(-1) + ' → ' + side(1) + ' + 电能',
  }
}

function commit(b: Cell, dt: number, d: Discharge): CellResult {
  const system = describe(d)
  const products: Amounts = {}
  for (const [key, n] of Object.entries(d.changes)) {
    const gas = FLUIDS[key]?.kind === 'gas'
    const output = gas ? b.gasOutBuf : b.liqOutBuf
    const input = gas ? b.gasIn : b.electrolyte
    addStock(n > 0 ? output : input, { [key]: n })
    if (n > 0) products[key] = n / dt
  }
  const plate = d.pair.donor.plate
  if (plate && d.wear) {
    let spent = (plateWear(b)[plate] ?? 0) + d.wear
    while (spent >= 1 - 1e-9) {
      const index = b.anode.findIndex((s) => s.type === plate)
      if (index < 0) break
      b.anode.splice(index, 1)
      spent = Math.max(0, spent - 1)
    }
    setPlateWear(b, plate, spent)
  }
  return {
    system,
    tag: d.power
      ? system.name + (b.temp > 105 ? ' · 过热' : d.reason ? ' · ' + d.reason : '')
      : d.reason || '等待进料',
    generationKW: d.power,
    heatKW: d.heat,
    electrical: plate ? { ...d.electrical, wearFraction: plateWear(b)[plate] } : d.electrical,
    products,
  }
}

export function reactCell(game: GameState, b: Cell, dt: number): CellResult {
  b.socPct = 0
  if (dt <= 0) return { tag: '待机' }
  const temp =
    b.temp < 15
      ? Math.max(0.55, 0.55 + ((b.temp + 20) * 0.45) / 35)
      : Math.max(0.7, 1 - Math.max(0, b.temp - 105) * 0.004)
  const speed = temp * (hasPerk(game, 'electrochem_catalyst') ? 1.25 : 1)
  const path = installedStorage(b)
  if (path) return storage(game, b, dt, speed, path)
  if (!b.legacy && b.cellMode === 'charge') return { tag: '等待可恢复的电极对' }
  const { best, hint } = discharge(b, dt, speed, loadBudget(game, b))
  return best ? commit(b, dt, best) : { tag: hint }
}

// Query the same half-reactions without drawing any current. An empty,
// blocked or charging cell must not reserve part of another cell's load.
export function readyToDischarge(b: Cell) {
  if (b.cellMode === 'electrolysis' || installedStorage(b)) return false
  return b.legacy || (b.cellMode !== 'charge' && !!discharge(b, 1, 1, Infinity).best)
}

function discharge(b: Cell, dt: number, speed: number, availableKW: number) {
  return selectDischarge(
    {
      anode: b.anode.map((s) => s.type),
      cathode: b.cathode.map((s) => s.type),
      gas: b.gasIn,
      liquid: b.electrolyte,
      wear: plateWear(b),
      gasRoom: cellLimits.gasProduct - getFluidTotal(b.gasOutBuf),
      liquidRoom: cellLimits.liquidProduct - getFluidTotal(b.liqOutBuf),
      availableKW,
      speed,
    },
    couples,
    dt,
  )
}
