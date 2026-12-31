import type { GameState } from '@/core/types/game'
import type { Amounts, Item } from '@/core/types/material'
import { paths } from '@/simulation/space/chemistry'
import { addMoles, fluidEnthalpy, spatialBalance } from '@/simulation/fluid/balance'
import { readAir } from '@/simulation/environment/air'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { liquidInventory } from '@/simulation/chemistry/inventory'
import { plateCapacity } from '@/data/structure'
import { SUBSTANCES } from '@/data/substances'
import { aperture } from '@/world/space/links'
import { FACES, adjacent, panelAt } from '@/world/space/geometry'
import { occupiedLevels } from '@/world/space/levels'
import { isChamber } from '@/buildings/guards'

function add(map: Amounts, key: string, n: number) {
  map[key] = (map[key] ?? 0) + n
}
// Stock held on belts, in product queues, lines, phase traps and machines.
// Keep solid heat and inventories in their native units when no thermal
// datum exists. Do not include panel meter readings as another tank.
function machinery(g: GameState) {
  const moles: Amounts = {},
    pieces: Amounts = {}
  let enthalpy = 0
  function fluid(amounts: Amounts | undefined, t: number) {
    if (!amounts) return
    addMoles(moles, amounts)
    enthalpy += fluidEnthalpy(amounts, t)
  }
  function item(stock: Item) {
    add(pieces, stock.type, stock.amount ?? 1)
    if (stock.mat?.items) {
      for (const sub of stock.mat.items) item(sub)
      return
    }
    if (stock.mat?.fluids) {
      fluid(stock.mat.fluids, stock.temp)
      return
    }
    const m = evalSolidEntity(stock)
    for (const [key, ratio] of Object.entries(m.comp)) {
      const species = SUBSTANCES[key]
      if (species) add(moles, key, (ratio * (stock.massG ?? m.massG)) / species.molarMass)
    }
  }
  for (const w of occupiedLevels(g.world))
    for (const row of w.grid)
      for (const b of row) {
        if (!b) continue
        if ('fluids' in b) fluid(b.fluids, b.temp)
        if ('held' in b) fluid(b.held, b.temp)
        if ('frozen' in b && b.frozen) addMoles(moles, b.frozen)
        if (isChamber(b)) {
          fluid(b.gasesIn, b.chamberTemp)
          fluid(liquidInventory(b), b.chamberTemp)
          fluid(b.gasOutBuf, b.gasOutTemp)
          fluid(b.liqOutBuf, b.outputTemp)
        }
        if ('item' in b && b.item) item(b.item)
        if ('outputItem' in b && b.outputItem) add(pieces, b.outputItem, 1)
        for (const key of [
          'items',
          'solids',
          'outputQueue',
          'outQueue',
          'fuelBuf',
          'anode',
          'cathode',
        ] as const) {
          const list = (b as Partial<Record<typeof key, Item[]>>)[key]
          if (list) for (const entry of list) item(entry)
        }
      }
  return { moles, pieces, enthalpy }
}

// Resolve spatial inventories by actual material openings. Devices on
// opposite sides of a sealed plate are external terms of that region.
// This is diagnostic code only. Never use these groups to skip a step.
export function accounts(g: GameState) {
  const w = g.world,
    s = w.space,
    m = s.materials,
    l = s.ledger
  const pending = new Set([...w.media.keys(), ...s.liquids.keys(), ...s.deposits.keys(), ...s.grains.keys()])
  const domains = []
  let backgroundHeat = 0,
    plates = 0
  const background: Amounts = {},
    external: Amounts = {},
    generated: Amounts = {}
  for (const start of pending) {
    const ids = [start]
    pending.delete(start)
    for (const id of ids) {
      const base = readAir(g, id, true)
      addMoles(background, base.fractions, base.amountSL)
      backgroundHeat += base.amountSL * fluidEnthalpy(base.fractions, base.temp)
      for (const d of FACES) {
        const next = adjacent(s, id, d)
        if (!pending.has(next) || !(aperture(panelAt(s, id, d)) > 0)) continue
        pending.delete(next)
        ids.push(next)
      }
    }
    domains.push({ start, count: ids.length, ...spatialBalance(g, ids) })
  }
  for (const panel of s.panels.values()) plates += plateCapacity(s.scale, panel) * panel.temp
  addMoles(external, m.in)
  addMoles(external, m.solidIn, 1, true)
  addMoles(external, m.out, -1)
  addMoles(external, w.atmosphere.imported)
  addMoles(external, w.atmosphere.exported, -1)
  let reactionHeat = 0
  if (s.chemistry) {
    const meter = s.chemistry
    for (const [name, extent] of Object.entries(meter.net)) {
      const path = paths.find((p) => p.rule.id === name)
      if (!path) throw Error('unknown reaction in ledger ' + name)
      for (const [key, n] of Object.entries(path.nu)) add(generated, key, n * extent)
      reactionHeat += meter.heat[name] ?? 0
    }
  }
  // Subtract the implicit atmosphere on entry/exit from the sparse map.
  // Keep open and unmetered terms explicit. A paired residual of zero is
  // not evidence of absolute closure in a pre-existing open-world model.
  const balance: Amounts = {}
  let heat = plates - backgroundHeat
  for (const region of domains) {
    for (const [key, n] of Object.entries(region.moles)) add(balance, key, n)
    heat += region.heat
  }
  for (const row of [background, external, generated])
    for (const [key, n] of Object.entries(row)) add(balance, key, -n)
  const boundaryHeat =
    l.carriedIn - l.carriedOut + l.heatIn - l.heatOut + l.groundHeat + l.atmosphericHeat + l.pumpHeat
  return {
    domains,
    devices: machinery(g),
    plates,
    external,
    generated,
    boundaryHeat,
    reactionHeat,
    balance,
    heat: heat - boundaryHeat - reactionHeat,
  }
}
export function residual(first: ReturnType<typeof accounts>, now: ReturnType<typeof accounts>) {
  const delta = { ...now.balance }
  for (const [key, n] of Object.entries(first.balance)) add(delta, key, -n)
  return { moles: delta, heat: now.heat - first.heat }
}
