import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { LiquidLayer, Space } from '@/core/types/space'
import { AREA } from '@/data/atmosphere'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { addAmounts, layer, scaled } from '@/simulation/fluid/liquids'
import { addLiquid, setLayers } from '@/simulation/space/matter'
import { gasPressure, mixedTemperature } from '@/simulation/thermal/physics'
import {
  adjacent,
  buildingAt,
  cellVolume,
  DOWN,
  FACES,
  gasVolume,
  solidVolume,
  panelAt,
  solid,
  UP,
} from './geometry'
import { waterMount } from './lines'

// The same absolute pressure ceiling as the free-space expansion solver.
const MAX_BAR = 12
const EPS = 1e-9

/** Lower layers stay in the cell. Split a stratum proportionally so its
 * composition and sensible heat travel together, even in old custom volumes. */
function liftOverflow(s: Space, id: number, room: number, incoming: LiquidLayer[]) {
  for (const item of incoming) addLiquid(s, id, item.fluids, item.temp)
  const kept: LiquidLayer[] = [],
    overflow: LiquidLayer[] = []
  for (const l of s.liquids.get(id)!.layers) {
    if (room >= l.liters - EPS) kept.push(l)
    else if (room <= EPS) overflow.push(l)
    else {
      const part = room / l.liters
      kept.push(layer(scaled(l.fluids, part), l.temp))
      overflow.push(layer(scaled(l.fluids, 1 - part), l.temp))
    }
    room -= l.liters
  }
  setLayers(s, id, kept)
  return overflow
}

/** Work on detached inventories, once per contiguous run. Nothing may
 * cross a plate, an existing liquid seal or a room boundary. No side search,
 * flow events, production credit or background replenishment during a stroke. */
export function displaceFill(g: GameState, cells: Set<number>, touched: Set<number>) {
  const w = g.world,
    s = w.space
  const failures = new Map<number, string>()
  for (const bottom of cells) {
    if (cells.has(adjacent(s, bottom, DOWN))) continue
    const conflict = lift(bottom)
    if (conflict) failures.set(conflict.cell, conflict.reason)
  }
  return failures
  function lift(bottom: number) {
    let id = bottom
    let liquid: LiquidLayer[] = []
    let gas: Amounts = {},
      amount = 0,
      temp = 25
    let room: number | undefined
    const stop = (cell: number, why: string) => {
      const missing = liquid.reduce((v, l) => v + l.liters, 0)
      return {
        cell,
        reason:
          why +
          (missing > EPS
            ? '，还缺 ' + Math.ceil(missing - EPS) + ' L 容积'
            : '，气体无处排出或超过 ' + MAX_BAR + ' bar'),
      }
    }
    for (;;) {
      const removing = cells.has(id)
      const air = readAir(g, id)
      const device = !removing && liquid.length ? buildingAt(w, id) : null
      if (device && device.type !== 'pump' && (!waterMount(device.type) || device.type === 'belt'))
        return stop(id, '设备阻挡液体')
      if (amount > EPS && (room !== air.space.room || air.volumeL <= EPS)) return stop(id, '气相不连通')
      if (amount <= EPS) room = air.space.room
      // Heat capacity and component amounts are linear in standard litres.
      // Use the measured fractions directly, without a second stock per cell.
      temp = mixedTemperature(temp, gas, air.temp, air.fractions, air.amountSL)
      amount += air.amountSL
      addAmounts(gas, air.fractions, air.amountSL)
      if (removing) {
        liquid.push(...(s.liquids.get(id)?.layers ?? []))
        s.liquids.delete(id)
        w.media.delete(id)
      } else {
        let free = air.volumeL
        if (liquid.length) {
          liquid = liftOverflow(s, id, cellVolume(w, id) - solidVolume(s, id), liquid)
          free = gasVolume(w, id)
        }
        const pressure = gasPressure(amount, free, temp)
        const retained = free <= EPS ? 0 : pressure > MAX_BAR ? MAX_BAR / pressure : 1
        setAirStock(g, id, retained === 1 ? gas : scaled(gas, retained), temp)
        amount *= 1 - retained
        if (amount > EPS) gas = scaled(gas, 1 - retained)
      }
      touched.add(id)
      const above = adjacent(s, id, UP)
      if (!cells.has(above) && !liquid.length && amount <= EPS) return null
      if (s.panels.size && panelAt(s, id, UP)) return stop(id, '板材封顶')
      if (above < 0) return stop(id, '已达世界上限')
      if (solid(w, above)) return stop(above, '上方是实体')
      id = above
    }
  }
}

/** Stale velocities must not reappear on an opened face or show a
 * waterfall after a paused fill. Unrelated parts of a river keep momentum. */
export function invalidateFlow(s: Space, touched: Set<number>) {
  if (!touched.size) return
  const columns = new Set<number>()
  for (const id of touched) columns.add(id % AREA)
  const affected = (id: number) => columns.has(id % AREA)
  if (s.momentum?.size) {
    s.momentum = new Map(s.momentum)
    for (const key of s.momentum.keys()) {
      const dir = key < 0 ? (-key % 2 ? 1 : 2) : key % 6
      const cell = key < 0 ? Math.floor((-key - dir) / 2) : Math.floor(key / 6)
      if (affected(cell) || affected(adjacent(s, cell, FACES[dir]!))) s.momentum.delete(key)
    }
  }
  function clean<T>(source: Map<number, T>) {
    let result = source
    for (const id of source.keys())
      if (affected(id)) {
        if (result === source) result = new Map(source)
        result.delete(id)
      }
    return result
  }
  s.currents = clean(s.currents)
  s.flows = clean(s.flows)
  s.phaseLimit = clean(s.phaseLimit)
  s.phaseRates = clean(s.phaseRates)
}
