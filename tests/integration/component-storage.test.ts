import { expect, test } from 'vitest'
import { createBuilding, createLegacyBuilding } from '@/buildings/factory'
import { setBuildingAt, getBuildingAt } from '@/world/grid'
import { deliverItem } from '@/progression/delivery'
import { buildCastMaterial, cloneSolidMat } from '@/simulation/chemistry/materials'
import { stepAssembler } from '@/simulation/production/assembler'
import { stepBottler } from '@/simulation/logistics/bottler'
import { stepTrap } from '@/simulation/fluid/trap'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { checkpoint, experiment } from './experiment'
import { serializeGame } from '@/persistence/json/serialize'
import { restoreJson } from '@/persistence/json/restore'

test('齿轮形状、强度与材料按用途验收，封包、存读档与交付不改变加工来源', async () => {
  const { g, x, y } = experiment()
  const assembler = Object.assign(createBuilding('assembler', 1, 'gear'), { powered: true })
  const core = Object.assign(createBuilding('assembler', 1, 'core'), { powered: true })
  setBuildingAt(g, x, y, assembler)
  setBuildingAt(g, x, y + 2, core)
  const unsuitable = buildCastMaterial({ water: 1 })
  expect(tryInsertItem(g, x, y + 2, 'gear', 1, 25, unsuitable)).toBe(false)
  expect(tryInsertItem(g, x, y + 2, 'gear', 1, 25, { form: 'ingot', comp: { fe: 1 } })).toBe(false)
  expect(tryInsertItem(g, x, y, 'iron_ingot', 1, 25, { form: 'ingot', comp: { cu: 1 } })).toBe(false)
  for (let i = 0; i < 2; i++)
    expect(tryInsertItem(g, x, y, 'iron_ingot', 1, 80, { form: 'ingot', comp: { fe: 0.95, cu: 0.05 } })).toBe(
      true,
    )
  stepAssembler(g, x, y, assembler, 0.5)
  for (const w of await checkpoint(g)) {
    const a = getBuildingAt(w, x, y)
    if (a?.type !== 'assembler') throw Error('组装机丢失')
    expect(a.progress).toBeCloseTo(0.5 / 1.7)
    expect(a.outputMat?.origin).toBe('machined')
    expect(a.outputMat?.comp?.cu).toBeCloseTo(0.05)
  }
  stepAssembler(g, x, y, assembler, 2)
  const made = assembler.outputMat
  expect(assembler.outputItem).toBe('gear')
  expect(made?.origin).toBe('machined')
  expect(tryInsertItem(g, x, y + 2, 'gear', 1, 50, made)).toBe(true)
  expect(tryInsertItem(g, x, y + 2, 'circuit', 1, 50)).toBe(true)
  stepAssembler(g, x, y + 2, core, 3)
  expect(core.outputItem).toBe('core')
  const stash = createBuilding('storage', 1)
  stash.items = [
    {
      type: 'package',
      temp: 25,
      mat: {
        kind: 'package',
        items: [
          { type: 'gear', temp: 25, mat: made },
          { type: 'gear', temp: 25, mat: buildCastMaterial({ molten_iron: 1 }) },
          { type: 'gear', temp: 25, mat: buildCastMaterial({ molten_iron: 0.6, molten_copper: 0.4 }) },
        ],
      },
    },
  ]
  setBuildingAt(g, x + 4, y, stash)
  for (const w of await checkpoint(g)) {
    w.progress.stageIndex = 3
    const s = getBuildingAt(w, x + 4, y)
    if (s?.type !== 'storage') throw Error('仓库丢失')
    const pack = s.items[0]
    if (!pack || typeof pack === 'string') throw Error('货包丢失')
    expect(pack.mat?.items?.map((i) => i.mat?.origin)).toEqual(['machined', 'cast', 'cast'])
    deliverItem(w, pack.type, 0, 0, pack.mat)
    expect(w.progress.stageProg.s4_cast).toBe(1)
    expect(w.progress.stageProg.s4_alloy).toBe(1)
  }
})

test('灌装机拒绝高压与封口，保留封罐压力、温度和所有混合组分，背压过高不卸料', async () => {
  const { g, x, y } = experiment()
  const fill = createBuilding('bottler', 1),
    src = createBuilding('pipe', 1)
  setBuildingAt(g, x + 1, y, fill)
  const hp = createBuilding('hp_pipe', 1)
  hp.fluids = { o2: 200 }
  setBuildingAt(g, x, y, hp)
  stepBottler(g, x + 1, y, fill, 1)
  expect(hp.fluids.o2).toBe(200)
  expect(fill.flowWarning).toContain('降压')
  src.fluids = { o2: 21, n2: 79 }
  src.temp = 52
  src.pressure = 0.65
  setBuildingAt(g, x, y, src)
  fill.closedMask = 8
  stepBottler(g, x + 1, y, fill, 1)
  expect(fill.volL).toBe(0)
  fill.closedMask = 0
  stepBottler(g, x + 1, y, fill, 1)
  expect(src.volL).toBe(0)
  for (const w of await checkpoint(g)) {
    const f = getBuildingAt(w, x + 1, y)
    if (f?.type !== 'bottler') throw Error('灌装机丢失')
    const can = cloneSolidMat(f.outQueue[0]?.mat)
    expect(can).toMatchObject({ temp: 52, sealBar: 0.65, fluids: { o2: 21, n2: 79 } })
    const unpack = createBuilding('bottler', 1)
    unpack.mode = 'empty'
    setBuildingAt(w, x + 3, y, unpack)
    expect(tryInsertItem(w, x + 3, y, 'canister', 1, 25, can)).toBe(true)
    const pipe = createBuilding('pipe', 1)
    pipe.pressure = 1
    setBuildingAt(w, x + 4, y, pipe)
    stepBottler(w, x + 3, y, unpack, 1)
    expect(pipe.volL).toBe(0)
    pipe.pressure = 0.5
    stepBottler(w, x + 3, y, unpack, 1)
    expect(pipe.fluids).toEqual({ o2: 21, n2: 79 })
    expect(unpack.volL).toBe(0)
  }
})

test('兼容设备与新版共存，扩散、拆分相关配置和堵塞中的气体原位恢复', async () => {
  const { g, x, y } = experiment()
  const old = createLegacyBuilding('intake', 1)
  const valve = createLegacyBuilding('regulator', 2)
  const modern = createBuilding('intake', 1)
  const tank = createBuilding('tank', 1)
  tank.minPurity = { 1: 90 }
  const m = createBuilding('membrane', 1)
  Object.assign(m, {
    film: 'sieve',
    area: 2,
    permeate: { h2: 3.25 },
    residue: { co: 2, n2: 3 },
    residueBar: 4.2,
  })
  const sep = createLegacyBuilding('electrolyzer', 1)
  sep.pendingGas = { o2: 13 }
  for (const [dx, b] of [old, valve, modern, tank, m, sep].entries()) setBuildingAt(g, x + dx, y, b)
  for (const w of await checkpoint(g)) {
    expect(getBuildingAt(w, x, y)).toMatchObject({ legacy: true, blowMode: 'auto' })
    expect(getBuildingAt(w, x + 1, y)).toMatchObject({ legacy: true, throttle: false })
    expect(getBuildingAt(w, x + 2, y)).toMatchObject({ blowMode: 'mixed' })
    expect(getBuildingAt(w, x + 2, y)?.legacy).toBeFalsy()
    expect(getBuildingAt(w, x + 3, y)?.minPurity?.[1]).toBe(90)
    expect(getBuildingAt(w, x + 4, y)).toMatchObject({
      area: 2,
      film: 'sieve',
      permeate: { h2: 3.25 },
      residue: { co: 2, n2: 3 },
      residueBar: 4.2,
    })
    expect(getBuildingAt(w, x + 5, y)).toMatchObject({ legacy: true, pendingGas: { o2: 13 } })
  }
  const saved = serializeGame(g)
  expect(() => restoreJson(JSON.stringify({ ...saved, modules: [{ id: 10, purity: { 1: 101 } }] }))).toThrow()
})

test('排液口无液体接收端时保持积液，接通低压管后恢复', () => {
  const { g, x, y } = experiment()
  const trap = createBuilding('steam_trap', 1),
    src = createBuilding('pipe', 1),
    dest = createBuilding('pipe', 1)
  src.fluids = { water: 4, ch3oh: 1 }
  setBuildingAt(g, x, y, src)
  setBuildingAt(g, x + 1, y, trap)
  stepTrap(g, x + 1, y, trap, 1)
  setBuildingAt(g, x + 2, y, createBuilding('vent', 1))
  stepTrap(g, x + 1, y, trap, 1)
  expect(src.fluids).toEqual({ water: 4, ch3oh: 1 })
  setBuildingAt(g, x + 2, y, dest)
  stepTrap(g, x + 1, y, trap, 1)
  expect(dest.volL).toBeGreaterThan(0)
  expect((dest.fluids.ch3oh ?? 0) / dest.volL).toBeCloseTo(0.2)
  expect(dest.volL + src.volL).toBeCloseTo(5)
})
test('同温同材齿轮的不同来源在储存压缩和交付后仍可区分', async () => {
  const { g, x, y } = experiment()
  const b = createBuilding('storage', 1)
  const gear = buildCastMaterial({ molten_iron: 1 })
  b.items = [
    { type: 'gear', temp: 35, mat: gear },
    { type: 'gear', temp: 35, mat: { ...gear, origin: 'machined' } },
    { type: 'gear', temp: 35, mat: gear },
  ]
  setBuildingAt(g, x, y, b)
  for (const state of await checkpoint(g)) {
    state.progress.stageIndex = 3
    const storage = getBuildingAt(state, x, y)
    if (storage?.type !== 'storage') throw Error('库存丢失')
    const origins = storage.items.map((it) => (typeof it === 'string' ? undefined : it.mat?.origin))
    expect(origins).toEqual(['cast', 'machined', 'cast'])
    for (const it of storage.items) if (typeof it !== 'string') deliverItem(state, it.type, 0, 0, it.mat)
    expect(state.progress.stageProg.s4_cast).toBe(2)
  }
})
