import { isPortClosed } from '@/buildings/masks'
import { rotate } from '@/core/directions'
import type { Building, Direction } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { DX, DY, ELECTROLYZER_WATER_LS } from '@/data/balance'
import { motors } from '@/data/components'
import { splitPaths, splitStage } from '@/data/electrochem'
import { addStock } from '../chemistry/inventory'
import { getFluidTotal } from '../fluid/properties'
import { pushFluidToTarget } from '../fluid/transfer'
import { electricalReading, externalDrive } from './circuit'
import type { CellResult } from './electrochem'

type Cell = Building<'cell'>

// Products stay in the compartment where the half-reaction occurred.
// A shared hood collects a single mixture. No subsequent sorting is done.
export function reverseCell(game: GameState, x: number, y: number, b: Cell, dt: number): CellResult {
  const side = rotate(b.dir)
  const send = (dir: Direction, map: Amounts, preview = false) => {
    if (isPortClosed(b, dir)) return 0
    const n = getFluidTotal(map)
    if (!n) return 0
    const moved = pushFluidToTarget(
      game,
      x + DX[dir],
      y + DY[dir],
      dir,
      map,
      n,
      Math.max(b.temp, 45),
      'low',
      1.5,
      preview ? 'preview' : 'deliver',
    )
    if (!preview && moved > 0) addStock(map, map, -moved / n)
    return moved
  }
  send(b.dir, b.gasOutBuf)
  if (b.splitGas) send(side, b.splitGas)
  b.socPct = 0
  const path = splitPaths.find((p) => (b.electrolyte[p.feed] ?? 0) > 1e-8)
  const voltage = Math.min(splitStage.volts, b.biasV ?? splitStage.volts)
  const idle = (tag: string, requestKW = 0): CellResult => ({
    tag,
    requestKW,
    system: path?.reaction,
    electrical: path ? electricalReading(path.pair, voltage, 0, true) : undefined,
  })
  if (getFluidTotal(b.gasOutBuf) > 1e-6) return idle('正面集气罩积压，请接收产气')
  if (getFluidTotal(b.splitGas ?? {}) > 1e-6) return idle('右侧集气罩积压，请接收阳极产气')
  if (!path || dt <= 0) return idle('等待可电解的介质')
  if (b.circuit !== 'grid') return idle('电解需要接入电网')
  const { pair, feed, cathode, anode } = path
  const drive = externalDrive(pair, voltage, splitStage.headroom)
  if (!drive) return idle('电解电压不足')
  const front: Amounts = { [cathode.key]: cathode.amount }
  const positive: Amounts = { [anode.key]: anode.amount }
  const divided = b.divided !== false
  if (!divided) addStock(front, positive)
  if (!send(b.dir, front, true)) return idle('正面出口未接或已满')
  if (divided && !send(side, positive, true)) return idle('右侧出口未接或已满')

  const net = game.world.powerState.networks[b.netId]
  const motor = motors.electrolyzer
  const rate = ELECTROLYZER_WATER_LS
  const proposed = Math.min(b.electrolyte[feed] ?? 0, rate * drive * Math.min(dt, 1))
  const requestKW = (motor.ratedKW * proposed) / (rate * dt)
  // Only consume an allocation already included in the grid snapshot.
  // Several new cells starting together cannot all claim the same power.
  const allocated = Math.min(requestKW, b.energy?.requestKW ?? 0) * (net?.ratio ?? 0)
  if (!(allocated > 0)) return idle(net?.supply ? '等待电网分配' : '电网无供电', requestKW)
  const used = (proposed * allocated) / requestKW
  addStock(b.electrolyte, { [feed]: used }, -1)
  addStock(b.gasOutBuf, front, used)
  if (divided) addStock((b.splitGas ??= {}), positive, used)
  const products: Amounts = {}
  for (const p of [cathode, anode]) products[p.key] = (p.amount * used) / dt
  return {
    system: path.reaction,
    tag: (divided ? '分极集气' : '共室混合产气') + (allocated < requestKW ? ' · 供电不足' : ''),
    electrical: electricalReading(pair, voltage, allocated, true),
    requestKW,
    drawKW: allocated,
    workKW: allocated * motor.efficiency,
    heatKW: allocated * (1 - motor.efficiency),
    products,
  }
}
