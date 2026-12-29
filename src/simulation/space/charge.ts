import type { GameState } from '@/core/types/game'
import type { Panel } from '@/core/types/space'
import { bedForms, charge } from '@/data/bed'
import { isBelt } from '@/buildings/guards'
import { buildingAt, adjacent, opposite, solid, panelAt, DOWN } from '@/world/space/geometry'
import { wetTrack } from '@/world/space/lines'
import { pinAir } from './matter'
import { addSolid, takeSolid } from './fusion'
import { solidStock } from '../fluid/solids'
import { depositEnthalpy } from '../fluid/balance'
import { readAir } from '../environment/air'
import { gasPressure } from '../thermal/physics'
import { account } from './reactionMeter'

export function bedSupport(g: GameState, id: number) {
  const s = g.world.space
  return solid(g.world, adjacent(s, id, DOWN)) || !!panelAt(s, id, DOWN)
}
// A sealed feedthrough couples only to the belt on the exterior. Its
// direction selects loading or discharge. No speculative removal on failure.
export function transferCharge(g: GameState, p: Panel) {
  const w = g.world,
    s = w.space,
    id = p.cell,
    other = adjacent(s, id, p.dir),
    belt = buildingAt(w, other)
  if (!isBelt(belt)) return '面外请接传送带'
  if (belt.type === 'belt' && wetTrack(w, other)) return '轨面浸液'
  const input = belt.dir === opposite[p.dir]
  if (!input && belt.dir !== p.dir) return '请将传送带垂直对准墙面'
  const bed = s.deposits.get(id)
  if (input) {
    if (!bedSupport(g, id)) return '料床下方需要底板或地面'
    const item = belt.item
    if (!item || item.progress < 1 || item.moved) return '等待整件入仓'
    const c = charge(item.type)
    if (!c || item.mat || item.meltProg) return '仅接收未熔化的标准纯物料'
    const air = readAir(g, id)
    if (air.volumeL <= c.liters || gasPressure(air.amountSL, air.volumeL - c.liters, air.temp) > 12)
      return '净空或排气不足'
    pinAir(g, id)
    addSolid(s, id, c.key, c.units, item.temp)
    s.ledger.carriedIn += depositEnthalpy(solidStock({ [c.key]: c.units }, item.temp))
    account(s, id, { [c.species]: c.mol })
    belt.item = null
    return '已送入料床'
  }
  if (belt.item) return '等待出料带腾空'
  if (!bed) return '料床已空'
  const c = bedForms().find((c) => (bed.amounts[c.key] ?? 0) >= c.units)
  if (!c) return '不足一件 · 余料保留'
  pinAir(g, id)
  takeSolid(s, id, c.key, c.units, bed.temp)
  s.ledger.carriedOut += depositEnthalpy(solidStock({ [c.key]: c.units }, bed.temp))
  account(s, id, { [c.species]: c.mol }, -1)
  belt.item = { type: c.item, temp: bed.temp, progress: 0, fromDir: opposite[p.dir], moved: true }
  return '已取出整件'
}
