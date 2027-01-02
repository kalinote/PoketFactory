// Headless test fixtures. The same input program is bundled against both engines.
import type { GameState } from '@/core/types/game'
import { createGame } from '@/core/state'
import { setupStarterFactory } from '@/world/starter'
import { waterScene } from '../hyd-scenes'
import { siphon, column as standing, port, fillColumn } from '../../tests/integration/hyd-helpers'
import { drySite, metricSite } from '../metric-sites'
import { at, build, place, mixedLab } from '../z-labs'
import { dam, earthworks } from '../watershed-sites'
import { panel, workshopColumn, observe } from '../column'
import { shell } from '@/world/space/edit'
import { sparseControl } from './sparse'
import { charge } from '@/data/bed'
import { addSolid } from '@/simulation/space/fusion'
import { addLiquid } from '@/simulation/space/matter'
import { setAirStock } from '@/simulation/environment/air'
import { measureReactions } from '@/simulation/space/reactionMeter'
import { stepLiquids } from '@/simulation/space/liquid'
import type { Amounts } from '@/core/types/material'
import { plateCapacity } from '@/data/structure'
import { addMoles, fluidEnthalpy, spatialBalance } from '@/simulation/fluid/balance'
import { accounts, residual } from './accounts'
import { buildingAt, panelAt, siteOf } from '@/world/space/geometry'
import { bindProbe } from '@/simulation/fluid/probes'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { recomputePowerGrid } from '@/simulation/electricity/power'
export { stepSimulation as step } from '@/simulation/step'
export { createFrameClock } from '@/app/clock'
export { mulberry32 } from '@/core/random'

export type Action =
  | { op: 'gate'; id: number; opening: number }
  | { op: 'breach'; faces: [number, import('@/core/types/space').Face][] }
  | { op: 'reload' }
  | { op: 'power'; cell: number; on: boolean }
  | { op: 'dig'; cell: number }
  | { op: 'heat'; cell: number; temp: number }
  | { op: 'add'; cell: number; volume: number }
export interface Command {
  step: number
  order: number
  action: Action
}
// The injected sample belongs to this test program. Neither the solver nor
// the accounting code has to infer the dose from the observed inventory.
function dose(action: Extract<Action, { op: 'add' }>) {
  return { stock: { water: action.volume }, temperature: 25 }
}
export function apply(g: GameState, action: Action) {
  const s = g.world.space
  switch (action.op) {
    case 'dig':
      build(g, [{ action: 'dig', cell: action.cell }])
      break
    case 'power': {
      const device = buildingAt(g.world, action.cell)
      if (!device || device.type !== 'pump') throw Error('missing pump')
      device.powered = action.on
      device.powerRatio = action.on ? 1 : 0
      break
    }
    case 'gate':
      panelAt(s, action.id, 1)!.opening = action.opening
      s.gateRevision = (s.gateRevision ?? 0) + 1
      break
    case 'breach':
      build(
        g,
        action.faces.map(([cell, dir]) => ({ action: 'remove', cell, dir })),
      )
      break
    case 'reload': {
      const loaded = restoreJson(JSON.stringify(serializeGame(g)))
      recomputePowerGrid(loaded)
      Object.assign(g, {
        world: loaded.world,
        economy: loaded.economy,
        progress: loaded.progress,
        runtime: loaded.runtime,
      })
      break
    }
    case 'heat':
      s.liquids.get(action.cell)!.layers[0]!.temp = action.temp
      break
    case 'add': {
      const sample = dose(action)
      addLiquid(s, action.cell, sample.stock, sample.temperature)
      break
    }
  }
}

// Diagnostic replay only. Derive imposed inputs independently of the
// residual, in particular when heating and breaching a sealed chamber.
export function auditCommand(g: GameState, action: Action) {
  const moles: Amounts = {}
  let heat = 0
  const s = g.world.space
  if (action.op === 'add') {
    const { stock, temperature } = dose(action)
    addMoles(moles, stock)
    heat = fluidEnthalpy(stock, temperature)
  } else if (action.op === 'heat') {
    const l = s.liquids.get(action.cell)!.layers[0]!
    heat = fluidEnthalpy(l.fluids, action.temp) - fluidEnthalpy(l.fluids, l.temp)
  } else if (action.op === 'breach') {
    const removed = new Set(action.faces.map(([cell, dir]) => panelAt(s, cell, dir)))
    // retirePlate already books C * (panel temperature - 25) into
    // heatIn/heatOut. The raw stock above this boundary uses C * T.
    // Only the 25 °C reference enthalpy leaves with the hardware here.
    for (const p of removed) if (p) heat -= plateCapacity(s.scale, p) * 25
  }
  if (action.op !== 'reload') {
    apply(g, action)
    return { moles, heat }
  }
  // Format losses are not prescribed energy or matter. Keep them visible
  // both in the residual and in this before/after record.
  const before = accounts(g)
  apply(g, action)
  const after = accounts(g)
  const reload = { spatial: residual(before, after), before: before.devices, after: after.devices }
  return { moles, heat, reload }
}

export function fixture(name: string) {
  const commands: Command[] = []
  function send(step: number, action: Action) {
    commands.push({ step, order: commands.length, action })
  }
  let g: GameState
  if (name === 'starter' || name === 'starter3' || name === 'starter17') {
    g = createGame({ random: () => 0.5 })
    setupStarterFactory(g, 'F-2026', undefined, true, 1)
    if (name !== 'starter') sparseControl(g, name === 'starter3' ? 3 : 17)
  } else if (name === 'empty') g = drySite()
  else if (name === 'river' || name === 'dam' || name === 'surge') {
    g = metricSite()
    if (name === 'river') earthworks(g)
    else {
      const walls = dam(g)
      if (name === 'surge') {
        for (let n = 0; n < 6300; n++) stepLiquids(g, 1 / 30)
        send(1, { op: 'breach', faces: walls.map((p) => [p.cell, p.dir]) })
      }
    }
  } else if (name === 'breach') {
    const { g: sample, holes } = mixedLab()
    g = sample
    send(301, { op: 'breach', faces: holes.map((p) => [p.cell, p.dir]) })
  } else if (name === 'pool' || name === 'reload') {
    g = name === 'pool' ? drySite() : metricSite()
    build(g, [{ action: 'dig', cell: at(1, 0, -1) }])
    place(g, -2, 0, 0, 'pipe')
    addLiquid(g.world.space, at(1, 0, -1), { water: 1250 }, 26)
    setAirStock(g, at(1, 0, -1), { ar: 1e-8, n2: 200, o2: 60 }, 25)
    if (name === 'reload') for (let i = 0; i < 10; i++) send(10 + i * 13, { op: 'reload' })
  } else if (name === 'pump') {
    g = metricSite()
    build(g, [{ action: 'dig', cell: at(12, 12, -1) }])
    place(g, 12, 15, 0, 'pump', 0)
    place(g, 12, 14, 0, 'pipe')
    place(g, 12, 13, 0, 'steam_trap', 0)
    place(g, 11, 12, 0, 'terminal')
    place(g, 10, 12, 0, 'solar')
    recomputePowerGrid(g)
  } else if (name === 'siphon') {
    g = siphon().g
    place(g, 2, 2, 0, 'solar')
    recomputePowerGrid(g)
    send(90, { op: 'power', cell: at(1, 1), on: false })
    send(151, { op: 'power', cell: at(1, 1), on: true })
  } else if (name === 'cycle') {
    g = drySite()
    build(g, [
      ...standing(0),
      ...standing(4),
      port(0, 1, 'outlet'),
      port(4, 3, 'inlet'),
      panel(at(), 2, 'pipe'),
      panel(at(4), 2, 'pipe'),
    ])
    for (let i = 1; i <= 3; i++) place(g, i, 0, 0, 'pipe')
    for (let i = 0; i <= 4; i++) place(g, i, 1, 0, 'pipe')
    place(g, 4, 2, 0, 'terminal')
    place(g, 3, 2, 0, 'solar')
    fillColumn(g, 0, 2.7)
    fillColumn(g, 4, 0.92)
    place(g, 4, 0, 0, 'pump', 2)
    recomputePowerGrid(g)
  } else if (name === 'cut') {
    g = drySite()
    build(g, [
      { action: 'dig', cell: at(1, 0, -1) },
      { action: 'dig', cell: at(3, 0, -1) },
    ])
    addLiquid(g.world.space, at(1, 0, -1), { water: 2175 }, 25)
    send(90, { op: 'dig', cell: at(2, 0, -1) })
    send(241, { op: 'add', cell: at(1, 0, -1), volume: 100 })
  } else if (name === 'reflux') {
    g = workshopColumn(drySite())
    observe(g)
  } else if (name === 'control' || name === 'control-upper') {
    g = drySite()
    const v = place(g, -1, 0, 0, 'valve')
    const height = name === 'control-upper' ? 1 : 0
    if (height) build(g, shell(at(0, -1), 1, 1, 1))
    const b = place(g, 0, -1, height, 'tank')
    if (v.type !== 'valve' || b.type !== 'tank') throw Error(name)
    b.fluids = { water: 500 }
    const p = { ...siteOf(at(0, -1, height)), kind: 'device' as const }
    const sensor = {
      x: p.x,
      y: p.y,
      probe: bindProbe(g, p),
      signal: 'level' as const,
      above: true,
      low: 1,
      high: 2,
      running: false,
    }
    g.world.space.nodes = [
      { id: 1, op: 'test', sensor, inputs: [] },
      { id: 2, op: 'delay', inputs: [1], seconds: 5 },
    ]
    v.control = { ...sensor, logic: 2 }
  } else if (name === 'wake') {
    g = drySite()
    const a = at(1)
    build(g, shell(a, 2, 1, 1, 'insulated'))
    for (const id of [a, a + 1]) addLiquid(g.world.space, id, { water: 920 }, 25)
    send(90, { op: 'add', cell: a, volume: 100 })
    send(241, { op: 'heat', cell: a, temp: 108 })
    send(361, { op: 'breach', faces: [[a, 3]] })
  } else if (name === 'reaction') {
    g = drySite()
    const c = charge('coal')!
    build(g, [...shell(at(), 2, 1, 1, 'insulated'), panel(at(), 1, 'valve', 0, 0.5)])
    for (const id of [at(), at(1)]) {
      addSolid(g.world.space, id, c.key, c.units, 1050)
      setAirStock(g, id, id === at() ? { steam: 900 } : { n2: 900 }, 1050)
    }
    measureReactions(g, at())
    send(7, { op: 'gate', id: at(), opening: 1 })
    send(151, { op: 'gate', id: at(), opening: 0 })
  } else if (
    name === 'thermal' ||
    name === 'air' ||
    name === 'edge' ||
    name === 'interior' ||
    name === 'edge-upper' ||
    name === 'thermal-upper'
  ) {
    g = drySite()
    const edge = name.startsWith('edge') || name === 'interior'
    const height = name.endsWith('-upper') ? 1 : 0
    const x = name.startsWith('edge') ? 1 : 0
    if (height)
      build(
        g,
        shell(at(x), 2, 1, 1).filter((p) => p.dir !== 4),
      )
    const a = at(x, 0, height),
      b = a + 1
    build(g, [...shell(a, 2, 1, 1, 'insulated'), panel(a, 1, 'valve', edge ? 0 : 1, 0.25)])
    if (name === 'air') {
      setAirStock(g, a, { co2: 810, n2: 10, ar: 1e-8 }, 26)
      setAirStock(g, b, { n2: 900, o2: 30 }, 24)
    } else {
      addLiquid(g.world.space, a, { water: edge ? 1800 : 900 }, edge ? 25 : 110)
      addLiquid(g.world.space, b, { water: edge ? 700 : 900 }, edge ? 25 : 5)
      if (edge) {
        send(90, { op: 'gate', id: a, opening: 1 })
        send(240, { op: 'gate', id: a, opening: 0 })
        send(241, { op: 'heat', cell: a, temp: 108 })
        send(361, { op: 'gate', id: a, opening: 1 })
      }
    }
  } else g = waterScene(name)
  return { g, commands }
}

export function balance(g: GameState) {
  const w = g.world,
    s = w.space
  const ids = new Set([...w.media.keys(), ...s.liquids.keys(), ...s.deposits.keys(), ...s.grains.keys()])
  return spatialBalance(g, ids)
}

export { churn } from './lifecycle'

export { accounts, residual }
