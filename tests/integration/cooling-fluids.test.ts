import { expect, test, vi } from 'vitest'
import { createBuilding } from '@/buildings/factory'
import type { GameState } from '@/core/types/game'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { stepSimulation } from '@/simulation/step'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { checkpoint, experiment } from './experiment'

vi.mock('@/data/species', async (original) => {
  const data = await original<typeof import('@/data/species')>()
  const n = data.SUBSTANCES.n2
  return {
    ...data,
    SUBSTANCES: {
      ...data.SUBSTANCES,
      trial_gas: { ...n, gas: { ...n.gas, key: 'trial_gas' } },
      modified_gas: { ...n, gas: { ...n.gas, key: 'modified_gas' }, gamma: 1.29 },
    },
  }
})
vi.mock('@/persistence/codec/tables', async (original) => {
  const data = await original<typeof import('@/persistence/codec/tables')>()
  const extra = ['trial_gas', 'modified_gas']
  return {
    ...data,
    FLUID_LIST: [...data.FLUID_LIST, ...extra],
    SUBSTANCE_LIST: [...data.SUBSTANCE_LIST, ...extra],
  }
})

// Same footprint, seed, heat source, initial pressure and power supply.
// Two fins reject heat from the high side. The load is a real casting die.
function circuit(key: string) {
  const { g, x, y } = experiment(5, 6)
  const pipes = [
    [1, 1],
    [1, 2],
    [1, 3],
    [2, 3],
    [3, 3],
    [3, 1],
  ] as const
  for (const [dx, dy] of pipes) {
    const high = dx === 3 && dy === 1
    const pipe = createBuilding(high ? 'hp_pipe' : 'pipe', 1)
    pipe.fluids = { [key]: high ? 1200 : 400 }
    setBuildingAt(g, x + dx, y + dy, pipe)
  }
  const cooler = () => Object.assign(createBuilding('heat_exchanger', 1), { fluidClosedMask: 15 })
  setBuildingAt(g, x + 2, y + 1, createBuilding('compressor', 1))
  setBuildingAt(g, x + 3, y + 2, Object.assign(createBuilding('turbine', 2), { expander: true }))
  setBuildingAt(g, x + 2, y, createBuilding('terminal', 1))
  setBuildingAt(g, x + 1, y, createBuilding('solar', 1))
  setBuildingAt(g, x, y, createBuilding('solar', 1))
  setBuildingAt(g, x + 3, y, cooler())
  setBuildingAt(g, x + 4, y + 1, cooler())
  setBuildingAt(g, x + 3, y + 4, createBuilding('heat_pipe', 1))
  setBuildingAt(g, x + 3, y + 5, createBuilding('caster', 1))
  recomputePowerGrid(g)
  function sample(world: GameState, seconds: number, bypass = false, heatRate = 0.5) {
    const load = getBuildingAt(world, x + 3, y + 5)
    const regulator = getBuildingAt(world, x + 3, y + 2)
    const comp = getBuildingAt(world, x + 2, y + 1)
    const line = getBuildingAt(world, x + 3, y + 4)
    if (
      load?.type !== 'caster' ||
      comp?.type !== 'compressor' ||
      regulator?.type !== 'turbine' ||
      line?.type !== 'heat_pipe'
    )
      throw new Error('回路不完整')
    for (const fin of [getBuildingAt(world, x + 3, y), getBuildingAt(world, x + 4, y + 1)]) {
      if (fin?.type !== 'heat_exchanger') throw new Error('热端丢失')
      fin.closedMask = bypass ? 15 : 0
    }
    const n = seconds * 30
    let temp = 0,
      flow = 0,
      draw = 0,
      returned = 0,
      cooling = 0
    for (let i = 0; i < n; i++) {
      load.temp += heatRate / 30
      stepSimulation(world, 1 / 30)
      temp += load.temp / n
      flow += (comp.stream?.flow ?? 0) / n
      draw += (comp.energy?.drawKW ?? 0) / n
      returned += regulator.genKW / n
      // North-facing heat pipe sits below the return gas and above the load.
      cooling +=
        (((line.thermal?.from === 2 ? line.thermal.incoming : 0) -
          (line.thermal?.to === 2 ? line.thermal.outgoing : 0)) *
          (line.thermal?.capacity ?? 0)) /
        n
    }
    let inventory = 0
    for (const [dx, dy] of pipes) {
      const pipe = getBuildingAt(world, x + dx, y + dy)
      if (pipe?.type !== 'pipe' && pipe?.type !== 'hp_pipe') throw new Error('缺少管道')
      inventory += pipe.fluids[key] ?? 0
    }
    expect(inventory).toBeCloseTo(3200, 3)
    return { temp, flow, draw, returned, cooling }
  }
  return { g, sample, x, y }
}

test('同一制冷回路断开输电端、增大冷端负载，再复位', async () => {
  const { g, sample, x, y } = circuit('n2')
  sample(g, 45)
  const [unpowered, loaded] = await checkpoint(g)
  setBuildingAt(unpowered, x + 2, y, null)
  recomputePowerGrid(unpowered)
  const cutoff = sample(unpowered, 12)
  const normal = sample(g, 12)
  const heavy = sample(loaded, 12, false, 2)
  expect(cutoff.draw).toBe(0)
  expect(cutoff.flow).toBe(0)
  expect(cutoff.temp).toBeGreaterThan(normal.temp)
  expect(heavy.temp).toBeGreaterThan(normal.temp)
  expect(heavy.cooling).toBeGreaterThan(normal.cooling)
  setBuildingAt(unpowered, x + 2, y, createBuilding('terminal', 1))
  recomputePowerGrid(unpowered)
  const restored = sample(unpowered, 20)
  expect(restored.flow).toBeGreaterThan(0)
  expect(restored.draw).toBeGreaterThan(restored.returned)
  expect(restored.cooling).toBeGreaterThan(0)
}, 120000)

test('工质替换与热端故障实验，固定负载运行 120 秒后关闭散热，再恢复', async () => {
  const results = []
  for (const gas of ['n2', 'trial_gas', 'modified_gas']) {
    const { g, sample } = circuit(gas)
    const startup = sample(g, 60)
    expect(startup.flow).toBeGreaterThan(0)
    const restored = await checkpoint(g)
    const original = sample(g, 5)
    for (const world of restored) {
      const resumed = sample(world, 5)
      expect(Math.abs(resumed.temp - original.temp)).toBeLessThan(0.25)
      expect(Math.abs(resumed.flow - original.flow)).toBeLessThan(2)
      expect(resumed.draw).toBeCloseTo(original.draw, 1)
      expect(resumed.returned).toBeCloseTo(original.returned, 1)
    }
    sample(g, 25)
    const operating = sample(g, 30)
    const bypass = sample(g, 30, true)
    sample(g, 30)
    const recovered = sample(g, 30)
    expect(operating.cooling).toBeGreaterThan(0)
    expect(operating.flow).toBeGreaterThan(0)
    expect(operating.draw).toBeGreaterThan(operating.returned)
    expect(operating.returned).toBeGreaterThan(0)
    expect(bypass.temp).toBeGreaterThan(operating.temp + 5)
    expect(bypass.cooling).toBeLessThan(0)
    expect(recovered.temp).toBeLessThan(bypass.temp - 5)
    expect(recovered.cooling).toBeGreaterThan(0)
    results.push({ operating, bypass, recovered })
  }
  expect(results[0]).toEqual(results[1])
  const nitrogen = results[0]!.operating,
    other = results[2]!.operating
  expect(other.flow).toBeCloseTo(nitrogen.flow, 4)
  expect(other.draw).toBeLessThan(nitrogen.draw - 1)
  expect(other.cooling).toBeLessThan(nitrogen.cooling)
  expect(other.temp).toBeGreaterThan(nitrogen.temp + 0.5)
}, 240000)
