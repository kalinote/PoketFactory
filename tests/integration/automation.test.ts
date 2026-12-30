import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import type { LogicNode } from '@/core/types/automation'
import type { SignalControl, Signal } from '@/core/types/building'
import { logicSnapshot, validateNetwork, acknowledge } from '@/simulation/fluid/logic'
import { sampleAllControls, manualControl } from '@/simulation/fluid/control'
import { bindProbe, measure } from '@/simulation/fluid/probes'
import { occupiedLevels } from '@/world/space/levels'
import { panelAt, siteOf, buildingAt } from '@/world/space/geometry'
import { encodeSaveString } from '@/persistence/codec/encode'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'
import { metricSite } from '../../scripts/metric-sites'
import { at, build, place } from './z-helpers'
function rig() {
  const g = metricSite(),
    s = g.world.space
  build(g, [{ action: 'panel', cell: at(), dir: 1, material: 'iron', fitting: 'heat' }])
  const heat = panelAt(s, at(), 1)!
  const v = place(g, -1, 0, 0, 'valve'),
    tank = place(g, 0, -1, 0, 'tank')
  if (v.type !== 'valve' || tank.type !== 'tank') throw Error('fixture')
  const nodes: LogicNode[] = (s.nodes = [])
  function add(id: number, signal: Signal, low: number, high: number, above = true) {
    const p = { ...siteOf(at(0, -1)), kind: 'device' as const }
    const sensor: SignalControl = {
      x: p.x,
      y: p.y,
      probe: bindProbe(g, p),
      signal,
      above,
      low,
      high,
      running: false,
    }
    nodes.push({ id, op: 'test', sensor, inputs: [] })
    return sensor
  }
  const tick = (n = 1, dt = 1 / 30) => {
    for (let i = 0; i < n; i++) sampleAllControls(g, occupiedLevels(g.world), dt)
  }
  return { g, s, heat, v, tank, nodes, tick, add }
}
test('P6-A 低位且有料，死区波动 60 秒只启停一次', () => {
  const { add, v, tank, nodes, tick } = rig()
  const c = add(1, 'level', 25, 75, false)
  add(2, 'temperature', 1, 10)
  nodes.push({ id: 3, op: 'and', inputs: [1, 2] })
  v.control = { ...c, logic: 3 }
  tank.temp = 0
  tick()
  expect(v.open).toBe(false)
  tank.temp = 25
  tick()
  expect(v.open).toBe(true)
  for (let i = 0; i < 1800; i++) {
    tank.fluids = { water: i % 2 ? 900 : 1100 }
    tick()
  }
  expect(v.control.changes).toBe(1)
  tank.fluids = { water: 1700 }
  tick()
  expect(v.open).toBe(false)
  expect(v.control.changes).toBe(2)
})
test('P6-B 温压或探头失效切断热桥，锁定优先于接管和复位', () => {
  const { g, add, heat, tank, nodes, tick } = rig()
  const c = add(1, 'temperature', 50, 80)
  add(2, 'pressure', 1, 2)
  nodes.push({ id: 3, op: 'or', inputs: [1, 2] }, { id: 4, op: 'not', inputs: [3] })
  heat.control = { ...c, logic: 4, trip: 3 }
  heat.driveRatio = 1
  heat.temp = 250
  for (const fault of ['温度', '压力', '探头']) {
    tank.temp = 25
    tank.pressure = 0
    tick(60)
    expect(heat.opening).toBe(1)
    const old = tank.sensorTag
    if (fault === '温度') tank.temp = 100
    else if (fault === '压力') tank.pressure = 3
    else tank.sensorTag = 999
    tick()
    expect(heat.targetOpening).toBe(0)
    expect(heat.control.locked).toBe(true)
    manualControl(g, heat, true)
    tick(60)
    expect(heat.opening).toBe(0)
    expect(heat.temp).toBe(250)
    expect(acknowledge(g, heat.control)).toBe(false)
    tank.temp = 25
    tank.pressure = 0
    tank.sensorTag = old
    tick()
    expect(heat.control.locked).toBe(true)
    expect(acknowledge(g, heat.control)).toBe(true)
    manualControl(g, heat, false)
  }
})
test('P6-C 共享五秒延时，恢复取消，计时三秒后十轮重载', async () => {
  const { g, add, heat, tank, nodes, tick, v } = rig()
  const c = add(1, 'liquidFlow', 1, 2, false)
  add(2, 'temperature', 5, 10)
  nodes.push({ id: 3, op: 'delay', inputs: [1], seconds: 5 }, { id: 4, op: 'and', inputs: [2, 3] })
  heat.control = { ...c, logic: 4 }
  v.control = { ...c, logic: 4 }
  tick(147)
  expect(v.open).toBe(false)
  tank.faceRates = [4, 4, 4, 4]
  tick()
  tank.faceRates = undefined
  tick(90)
  expect(nodes[2]!.elapsed).toBeCloseTo(3)
  let next = g
  for (let i = 0; i < 10; i++) {
    const json = restoreJson(JSON.stringify(serializeGame(next)))
    next = createGame()
    await decodeAndApplySaveString(next, await encodeSaveString(json))
  }
  const valve = buildingAt(next.world, at(-1))
  if (valve?.type !== 'valve') throw Error('missing')
  for (let i = 0; i < 59; i++) sampleAllControls(next, occupiedLevels(next.world), 1 / 30)
  expect(valve.open).toBe(false)
  sampleAllControls(next, occupiedLevels(next.world), 1 / 30)
  expect(valve.open).toBe(true)
}, 60000)
test('P6-D 跨层分接、失电、身份与失效动作', () => {
  const { g, heat, nodes, tick, v } = rig()
  build(g, [{ action: 'panel', cell: at(), dir: 4, material: 'iron', fitting: 'wall' }])
  const src = place(g, 0, 0, 1, 'pipe')
  const p = { ...siteOf(at(0, 0, 1)), kind: 'device' as const }
  const sensor: SignalControl = {
    ...p,
    signal: 'temperature',
    above: true,
    low: 5,
    high: 10,
    running: false,
    probe: bindProbe(g, p),
  }
  nodes.push({ id: 1, op: 'test', sensor, inputs: [] })
  heat.control = { ...sensor, logic: 1, failOpen: 0.25 }
  v.control = { ...sensor, logic: 1 }
  heat.driveRatio = 1
  tick()
  expect(v.open).toBe(true)
  heat.driveRatio = 0
  tick(60)
  expect(heat.opening).toBe(0.25)
  src.sensorTag = undefined
  heat.driveRatio = 1
  tick()
  expect(v.open).toBe(false)
  expect(heat.targetOpening).toBe(0.25)
  sensor.probe = bindProbe(g, p)
  tick()
  expect(v.open).toBe(true)
  manualControl(g, v, true)
  v.control.override = false
  tick()
  expect(v.open).toBe(false)
  manualControl(g, v, false)
  expect(v.open).toBe(true)
})
test('P6-E 组合环、双写、不同量纲、无样本、三值逻辑和带记忆反馈', () => {
  const { g, tank, add, nodes, v } = rig()
  add(1, 'absolute', 1, 2)
  add(2, 'pressure', 1, 2)
  const end = { end: v, logic: 1 }
  expect(() => validateNetwork(nodes, [end, end])).toThrow(/已有/)
  expect(() => validateNetwork([...nodes, { id: 3, op: 'greater', inputs: [1, 2] }], [])).toThrow(/单位/)
  expect(() => validateNetwork([...nodes, { id: 3, op: 'not', inputs: [3] }], [])).toThrow(/组合环/)
  nodes.push(
    { id: 3, op: 'not', inputs: [4] },
    { id: 4, op: 'hold', inputs: [3, 3] },
    { id: 5, op: 'not', inputs: [1] },
  )
  validateNetwork(nodes, [end])
  tank.sensorTag = 999
  expect(logicSnapshot(g, nodes, 1 / 60).read(5)).toBeNull()
  expect(logicSnapshot(g, [...nodes].reverse(), 1 / 30).read(4)).toBe(true)
  const point = { ...siteOf(at()), kind: 'cell' as const }
  expect(measure(g, point, 'fraction', 'water').value).toBeNull()
  expect(measure(g, point, 'liquidFlow').value).toBe(0)
})
