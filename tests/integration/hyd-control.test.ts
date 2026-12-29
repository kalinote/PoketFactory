import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import type { GameState } from '@/core/types/game'
import { loadGame, saveGame } from '@/persistence/local'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { encodeSaveString } from '@/persistence/codec/encode'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { recomputePowerGrid } from '@/simulation/electricity/power'
import { getBuildingPowerDemand } from '@/buildings/kinds'
import { manualControl, sampleAllControls } from '@/simulation/fluid/control'
import { bindProbe, measure, optionsAt, readingText } from '@/simulation/fluid/probes'
import { stepHydraulics } from '@/simulation/hydraulics/solve'
import { portView } from '@/simulation/hydraulics/inspection'
import { P_ATM_BAR } from '@/data/balance'
import { buildingAt, panelAt, siteOf, liquidAt } from '@/world/space/geometry'
import { atLevel, occupiedLevels } from '@/world/space/levels'
import { demolishAt } from '@/world/placement'
import { metricSite } from '../../scripts/metric-sites'
import { at, build, place, run } from './z-helpers'
import { charge, pipeAt, siphon } from './hyd-helpers'

async function roundTrip(g: GameState) {
  const store = new Map<string, string>()
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v)
    },
  }
  const local = createGame({ storage })
  expect(saveGame({ ...g, storage })).toBe(true)
  expect(loadGame(local, true)).toBe(true)
  const pf = createGame()
  await decodeAndApplySaveString(pf, await encodeSaveString(local))
  return pf
}

test('H9 本地存储和 PF 连续十轮 · 半开闸、跨层保持、流量、虹吸和高点气塞', async () => {
  const rig = siphon(metricSite())
  let g = rig.g
  const { ids } = rig
  ids.forEach((id) => charge(g, id))
  const crest = at(2, 0, 1)
  const p = { ...siteOf(crest), kind: 'device' as const, face: 1 as const }
  const gate = () => panelAt(g.world.space, at(3, 1), 1)!
  build(g, [
    {
      action: 'panel',
      cell: at(3, 1),
      dir: 1,
      fitting: 'valve',
      height: 0.5,
      span: 1,
      opening: 0.5,
      material: 'iron',
    },
  ])
  place(g, 2, 2, 0, 'solar')
  const sensor = bindProbe(g, p)
  gate().control = {
    probe: sensor,
    x: p.x,
    y: p.y,
    signal: 'liquidFlow',
    low: 2,
    high: 100,
    running: true,
    above: true,
    failOpen: 0.25,
    delay: 2,
    latch: true,
    changes: 3,
  }
  recomputePowerGrid(g)
  stepHydraulics(g, 1 / 30)
  const flow = measure(g, p, 'liquidFlow').value!
  expect(flow).toBeGreaterThan(2)
  for (let i = 0; i < 10; i++) {
    const check = liquidAt(g.world.space, at(4))
    const saved = ids.map((id) => ({ ...pipeAt(g, id).fluids }))
    const opening = gate().opening
    g = await roundTrip(g)
    expect(gate().opening).toBeCloseTo(opening, 7)
    expect(gate().control).toMatchObject({ probe: sensor, changes: 3, running: true, latch: true, delay: 2 })
    expect(gate().driveRatio).toBe(1)
    expect(pipeAt(g, crest).sensorTag).toBe(sensor.tag)
    expect(liquidAt(g.world.space, at(4))).toBeCloseTo(check, 6)
    expect(ids.map((id) => pipeAt(g, id).fluids)).toEqual(saved)
  }
  sampleAllControls(g, occupiedLevels(g.world).reverse(), 1 / 30)
  expect(gate().signalValue).toBeCloseTo(flow, 5)
  expect(gate().opening).toBeGreaterThan(0.5)
  expect(gate().control?.remaining).toBeUndefined()
  stepHydraulics(g, 1 / 30)
  expect(measure(g, p, 'liquidFlow').value).toBeGreaterThan(0)
  place(g, 2, -1, 1, 'vent')
  stepHydraulics(g, 1 / 30) // The final moving parcel draws air into the crest.
  stepHydraulics(g, 1 / 30)
  sampleAllControls(g, occupiedLevels(g.world), 1 / 30)
  const air = pipeAt(g, crest).held
  expect(Object.keys(air ?? {}).length).toBeGreaterThan(0)
  const delay = gate().control!.remaining
  expect(delay).toBeCloseTo(2 - 1 / 30)
  g = await roundTrip(g)
  expect(gate().control!.remaining).toBeCloseTo(delay!)
  expect(pipeAt(g, crest).held).toEqual(air)
  stepHydraulics(g, 1 / 30)
  expect(measure(g, p, 'liquidFlow').value).toBe(0)
  // An independent, empty meter can be dismantled without dumping the siphon.
  const meter = { ...siteOf(at(1, -1, 1)), kind: 'device' as const, face: 1 as const }
  build(g, [{ action: 'panel', cell: at(1, -1), dir: 4, material: 'iron', fitting: 'wall' }])
  place(g, 1, -1, 1, 'pipe')
  const bound = bindProbe(g, meter)
  Object.assign(gate().control!, { x: meter.x, y: meter.y, probe: bound })
  const view = atLevel(g, 1)
  expect(demolishAt(view, meter.x, meter.y)).toBe(true)
  place(g, 1, -1, 1, 'pipe')
  g = await roundTrip(g)
  expect(measure(g, { ...meter, tag: bound.tag }, 'liquidFlow').value).toBeNull()
  sampleAllControls(g, occupiedLevels(g.world), 1 / 30)
  expect(gate().targetOpening).toBe(0.25)
  expect(gate().control!.running).toBe(false)
  expect(bindProbe(g, meter).tag).not.toBe(bound.tag)
}, 60000)

test('H9 液层、气层、测压口及干燥状态区分，非法控制参数拒绝加载', () => {
  const { g } = siphon(metricSite())
  const source = { ...siteOf(at()), kind: 'cell' as const }
  expect(optionsAt(g, source)).not.toContain('level')
  expect(measure(g, source, 'depth').value).toBeCloseTo(0.9)
  expect(readingText('depth', 0.007)).toBe('0.007 m')
  expect(readingText('absolute', 1.01325)).toBe('1.01325 bar')
  expect(measure(g, source, 'liquidTemp').value).toBeCloseTo(25)
  expect(measure(g, source, 'pressure').value).toBeCloseTo(0.08829, 4)
  const dry = { ...source, z: 1 }
  expect(measure(g, dry, 'liquidTemp').value).toBe(null)
  expect(measure(g, dry, 'depth')).toMatchObject({ value: 0, reason: '探头干燥' })
  const port = { ...source, kind: 'panel' as const, face: 1 as const }
  expect(measure(g, port, 'pressure').value).toBeCloseTo(measure(g, source, 'pressure').value!, 4)
  const raw = serializeGame(g)
  const panel = (raw.space as { panels: object[] }).panels[0]!
  Object.assign(raw.space!, { version: 6 })
  Object.assign(panel, {
    fitting: 'valve',
    control: {
      signal: 'depth',
      low: 2,
      high: 1,
      x: 1,
      y: 1,
      above: false,
      running: true,
      probe: { kind: 'cell', z: 0 },
    },
  })
  expect(() => restoreJson(JSON.stringify(raw))).toThrow(/控制/)
  run(g, 1 / 30)
})

test('H9 手动停泵切断用电、保留自流，接管期间不覆盖自动保持值或重启', async () => {
  const { g, pump, ids } = siphon(metricSite())
  place(g, 2, 2, 0, 'solar')
  ids.forEach((id) => charge(g, id))
  pump.manualStop = true
  const read = (game: GameState) => {
    const b = buildingAt(game.world, at(1, 1))
    if (b?.type !== 'pump') throw Error('丢失液体泵')
    return b
  }
  const copy = await roundTrip(g)
  const m = read(copy)
  expect(m.manualStop).toBe(true)
  expect(getBuildingPowerDemand(m)).toBe(0)
  run(copy, 0.2)
  expect(m.lastWaterLS).toBe(0)
  expect(pipeAt(copy, at(2, 0, 1)).head).toMatchObject({ pumped: false, filled: true })
  expect(pipeAt(copy, at(2, 0, 1)).head!.flowLS).toBeGreaterThan(0)
  const origin = siteOf(at())
  m.manualStop = undefined
  m.control = {
    x: origin.x,
    y: origin.y,
    signal: 'depth',
    probe: { kind: 'cell', z: 0 },
    low: 0.1,
    high: 1.1,
    running: true,
    latch: true,
    above: false,
  }
  manualControl(copy, m, true)
  m.control.running = false
  const saved = await roundTrip(copy)
  const restored = read(saved)
  expect(restored.control).toMatchObject({ running: false, manual: true, latch: true })
  run(saved, 0.2)
  expect(getBuildingPowerDemand(restored)).toBe(0)
  manualControl(saved, restored, false)
  recomputePowerGrid(saved)
  expect(getBuildingPowerDemand(restored)).toBeGreaterThan(0)
  run(saved, 0.2)
  expect(restored.lastWaterLS).toBeGreaterThan(0)
})

test('H9 穿板管的控制测压与现场内侧读数一致，竖向孔高只扣一次', () => {
  const { g, s, ids } = siphon()
  ids.forEach((id) => charge(g, id))
  const pipe = pipeAt(g, at(1))
  pipe.pressure = 0.42
  const fitting = panelAt(s, at(1), 4)!
  expect(fitting.fitting).toBe('pipe')
  const point = { ...siteOf(fitting.cell), kind: 'panel' as const, face: fitting.dir }
  const view = portView(g, fitting)
  expect(view.inside).toBeCloseTo(P_ATM_BAR + 0.42 - 0.0981, 6)
  expect(measure(atLevel(g, 1), point, 'absolute').value).toBeCloseTo(view.inside, 8)
  expect(measure(g, point, 'pressure').value).toBeCloseTo(view.inside - P_ATM_BAR, 8)
})
