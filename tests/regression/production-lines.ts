import type { createBuilding } from '@/buildings/factory'
import type { buildCastMaterial } from '@/simulation/chemistry/materials'
import type { Building } from '@/core/types/building'
import type { WorldState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { BuildingId } from '@/data/buildings'

interface Engine extends Pick<WorldState, 'grid' | 'obstacles' | 'ores'> {
  createBuilding: typeof createBuilding
  buildCastMaterial: typeof buildCastMaterial
  step(dt: number): void
  recomputePowerGrid(): void
  progress(): { coins: number; counts: Amounts; stage: Amounts; supply: number; demand: number }
}

// One map drives six independent production lines with the original 30 Hz clock.
// Leave the starter line in place to cover map generation and deliveries.
export function runProductionLines(engine: Engine) {
  const { grid, ores, obstacles } = engine
  const starterBelts = grid.flatMap((row, y) =>
    row.flatMap((b, x) => (b?.type === 'belt' ? [{ x, y, b }] : [])),
  )
  const place = <K extends BuildingId>(x: number, y: number, type: K, fields: Partial<Building<K>> = {}) => {
    const b = engine.createBuilding(type, 1)
    Object.assign(b, fields)
    const row = grid[y]
    if (!row || x < 0 || x >= row.length) throw new RangeError('产线坐标越界')
    row[x] = b
    return b
  }
  const power = (x: number, y: number) => {
    place(x, y + 2, 'terminal')
    for (let i = 0; i < 3; i++) place(x + i, y + 3, 'solar')
  }
  ores['2,3'] = 'copper_ore'
  place(2, 3, 'miner')
  const smelter = place(3, 3, 'smelter', {
    solidOutMask: 6,
    gasOutDir: 0,
    gasOutMask: 1,
    chamberTemp: 800,
    gasFilter: 'so2',
    portFilters: { 0: ['so2'], 1: ['copper_ingot'], 2: ['feo'] },
    gasesIn: { o2: 3500 },
  })
  place(3, 2, 'vent')
  const slag = place(3, 4, 'storage', { outPaused: true })
  const copper = place(4, 3, 'storage', { outPaused: true })
  power(3, 3)

  obstacles['12,3'] = 'water'
  place(12, 3, 'pump')
  const pipe = place(13, 3, 'pipe')
  const tank = place(14, 3, 'tank')
  power(12, 3)

  const boiler = place(21, 3, 'smelter', {
    gasOutDir: 1,
    gasOutMask: 2,
    solidOutDir: 0,
    solidOutMask: 1,
    chamberTemp: 600,
    waterInL: 10,
  })
  const turbine = place(22, 3, 'turbine')
  place(23, 3, 'vent')
  power(21, 3)

  const feed = place(31, 3, 'tank', { fluids: { water: 30 }, volL: 30 })
  place(32, 3, 'electrolyzer')
  place(33, 3, 'gas_sep', { portFilters: { 1: ['h2'] } })
  const h2 = place(34, 3, 'tank')
  const o2 = place(32, 4, 'tank')
  power(32, 3)

  place(3, 12, 'packer', {
    packTargetCount: 3,
    buf: [
      { type: 'iron_ingot', temp: 60 },
      {
        type: 'gear',
        temp: 70,
        mat: engine.buildCastMaterial({ fe: 0.6, cu: 0.4 }, 'gear'),
      },
      {
        type: 'canister',
        temp: 25,
        mat: { kind: 'canister', fluids: { water: 6, ch3oh: 4 }, temp: 25 },
      },
    ],
  })
  const belt = place(4, 12, 'belt')
  place(5, 12, 'packer', { mode: 'unpack' })
  const unpacked = place(6, 12, 'storage', { outPaused: true })

  engine.recomputePowerGrid()
  const frames = []
  for (let tick = 1; tick <= 240; tick++) {
    engine.step(1 / 30)
    if (![1, 18, 60, 120, 240].includes(tick)) continue
    const snapshot = {
      tick,
      ...engine.progress(),
      starterBelts: starterBelts.map(({ x, y, b }) => [x, y, b.item?.type ?? null, b.item?.progress ?? null]),
      pipeFlowLS: pipe.lastFlowLS,
      smelting: [
        smelter.chamberTemp,
        smelter.progress,
        smelter.gasesIn.o2,
        copper.items.map((i) => i.type),
        slag.items.map((i) => i.type),
      ],
      pumping: [pipe.volL, pipe.pressure, tank.volL, tank.pressure],
      steam: [
        boiler.chamberTemp,
        boiler.waterInL,
        boiler.gasOutBuf.steam ?? 0,
        turbine.genKW,
        turbine.lastInTemp,
      ],
      electrolysis: [feed.volL, h2.fluids, o2.fluids],
      transport: [
        belt.item?.mat?.items?.map((i) => i.type) ?? [],
        unpacked.items.map((i) => [i.type, i.temp, i.mat?.fullName ?? null, i.mat?.fluids ?? null]),
      ],
    }
    frames.push(structuredClone(snapshot))
  }
  return frames
}

// Measure moving gas over a window, including ticks between compressor strokes.
export function measureMembrane(
  film: Building<'membrane'>,
  step: (dt: number) => void,
  total: (gas: Amounts) => number,
  seconds: number,
) {
  let delivered = 0,
    passedOxygen = 0,
    retained = 0,
    retainedOxygen = 0
  for (let tick = 0; tick < seconds * 30; tick++) {
    step(1 / 30)
    const flow = (film.flux ?? 0) / 30
    if (!flow) continue
    delivered += flow
    passedOxygen += (flow * (film.permeate.o2 ?? 0)) / total(film.permeate)
    // The unrestricted side vent empties the residue before each separation.
    retained += total(film.residue)
    retainedOxygen += film.residue.o2 ?? 0
  }
  return {
    rate: delivered / seconds,
    oxygen: delivered ? passedOxygen / delivered : 0,
    tail: retained ? retainedOxygen / retained : 0,
  }
}
