import { columnAt } from '@/world/space/surface'
import { expect, test } from 'vitest'
import { readAir, setAirStock } from '@/simulation/environment/air'
import { stepLiquids } from '@/simulation/space/liquid'
import { addLiquid } from '@/simulation/space/matter'
import {
  DOWN,
  adjacent,
  cellVolume,
  gasVolume,
  heightOf,
  liquidAt,
  panelAt,
  siteOf,
  solid,
} from '@/world/space/geometry'
import { at, build, feed, lab, settle, sumWater } from './z-helpers'

export function terrace() {
  const g = lab()
  const s = g.world.space
  s.hydrology = {
    version: 1,
    origin: 'new',
    beds: new Map(),
    boundaries: [],
    channel: new Set(),
    initial: {},
    initialHeat: 0,
  }
  const cells = [1, 2, 3, 4, 4, 3, 2, 1].flatMap((d, x) =>
    Array.from({ length: d }, (_, z) => at(x, 0, -z - 1)),
  )
  build(
    g,
    cells.map((cell) => ({ action: 'dig', cell })),
  )
  return { g, s, cells }
}
test('ZR-1 四级阶梯停排，开放格逐层落水，浅滩与底层库存守恒', () => {
  const { g, s, cells } = terrace()
  settle(g, 2)
  feed(g, at(0, 0, -1), 500, 25)
  let last = 0
  for (const seconds of [0, 1, 5, 25, 30]) {
    settle(g, seconds - last)
    last = seconds
    const records = cells.map((id) => {
      const down = adjacent(s, id, DOWN),
        current = s.currents.get(id),
        liters = liquidAt(s, id)
      return {
        ...siteOf(id),
        liters,
        fill: liters / cellVolume(g.world, id),
        flow: s.flows.get(id) ?? 0,
        vertical: current?.dir === DOWN ? current.rate : 0,
        horizontal: current && current.dir < 4 ? current.rate : 0,
        room: gasVolume(g.world, down),
        open: !solid(g.world, down) && !panelAt(s, id, DOWN),
        air: readAir(g, id).pressure,
        belowAir: readAir(g, down).pressure,
      }
    })
    if (process.env.ZR_POOL) console.log(JSON.stringify({ seconds, records, ledger: s.ledger }))
    expect(sumWater(g)).toBeCloseTo(500, 5)
    if (seconds >= 25)
      for (const r of records)
        if (r.open && r.room > 1) expect(r.liters, JSON.stringify(r)).toBeLessThanOrEqual(1e-8)
  }
  expect(
    sumWater(
      g,
      cells.filter((id) => heightOf(id) === -4),
    ),
  ).toBeGreaterThan(350)
})
test('ZR-1 实体底板和密封高压气囊均可承托液体', () => {
  for (const panel of [true, false]) {
    const g = lab(),
      s = g.world.space
    const id = at(0, 0, -1),
      down = at(0, 0, -2)
    build(g, [
      { action: 'dig', cell: id },
      { action: 'dig', cell: down },
      { action: 'panel', cell: id, dir: 0, material: 'iron', fitting: 'wall' },
      {
        action: 'panel',
        cell: id,
        dir: DOWN,
        material: 'iron',
        fitting: panel ? 'wall' : 'valve',
        opening: 1,
      },
    ])
    addLiquid(s, id, { water: 125 }, 25)
    if (!panel) setAirStock(g, down, { n2: 2000 }, 25)
    for (let i = 0; i < 30; i++) stepLiquids(g, 1 / 30)
    expect(liquidAt(s, id)).toBeCloseTo(125, 6)
    expect(sumWater(g)).toBeCloseTo(125, 6)
  }
})
test('ZR-1 下落液滴不会抬高不连续的水面，微量下落守恒', () => {
  const { g, s } = terrace()
  const top = at(3, 0, -1)
  const base = at(3, 0, -4)
  addLiquid(s, top, { water: 0.00003 }, 25)
  addLiquid(s, base, { water: 250 }, 25)
  expect(columnAt(g.world, 17, 20)).toMatchObject({ drop: top, liquid: base, top: -3.75, depth: 0.25 })
  settle(g, 1)
  expect(liquidAt(s, top)).toBeLessThan(1e-8)
  expect(sumWater(g)).toBeCloseTo(250.00003, 7)
})
