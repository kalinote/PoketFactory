import { expect, it } from 'vitest'
import { createBuilding, createLegacyBuilding } from '@/buildings/factory'
import { rotateBuilding } from '@/buildings/rotation'
import { categories, isTool } from '@/data/tools'
import { isBuildable } from '@/data/buildings'
import { getBuildingAt, setBuildingAt } from '@/world/grid'
import { placeAt, evaluatePlacement } from '@/world/placement'
import { retrofit, retrofitPlan, BACKUP_KEY } from '@/persistence/retrofit'
import { restoreJson } from '@/persistence/json/restore'
import { checkpoint, experiment } from './experiment'
import { SAVE_KEY } from '@/persistence/version'

it('普通与创造模式均不新建旧整机，存读档仍可保留原机和待排产物', async () => {
  const { g, x, y } = experiment()
  const retired = ['placeholder', 'gas_sep', 'electrolyzer'] as const
  const catalog = Object.values(categories).flatMap((c) => c.items)
  expect(catalog).toContain('membrane')
  for (const [i, type] of retired.entries()) {
    expect(isBuildable(type)).toBe(false)
    expect(isTool(type)).toBe(false)
    expect(catalog).not.toContain(type)
    for (const creative of [true, false]) {
      g.runtime.creativeMode = creative
      expect(evaluatePlacement(g, x + i, y, type).ok).toBe(false)
      expect(placeAt(g, x + i, y, type, 1)).toBe(false)
    }
    const b = createLegacyBuilding(type, 1)
    if (b.type === 'electrolyzer') b.pendingGas = { h2: 9, o2: 4.5 }
    setBuildingAt(g, x + i, y, b)
  }
  for (const w of await checkpoint(g)) {
    for (const [i, type] of retired.entries())
      expect(getBuildingAt(w, x + i, y)).toMatchObject(
        type === 'placeholder' ? { type } : { type, legacy: true },
      )
    expect(getBuildingAt(w, x + 2, y)).toMatchObject({ pendingGas: { h2: 9, o2: 4.5 } })
  }
})

it('扩展口与宿主一起预览、备份、切换，桥后独立设备和库存不变', async () => {
  const { g, x, y } = experiment()
  const stored = new Map<string, string>()
  g.storage = {
    getItem: (k) => stored.get(k) ?? null,
    setItem: (k, v) => {
      stored.set(k, v)
    },
  }
  const tank = createLegacyBuilding('tank', 1),
    ext = createLegacyBuilding('tank_ext', 1),
    fan = createLegacyBuilding('intake', 3)
  tank.fluids = { n2: 79, o2: 21 }
  for (const [i, b] of [tank, ext, createBuilding('bridge', 1), fan].entries()) setBuildingAt(g, x + i, y, b)
  const selected = { x: x + 1, y, b: ext }
  const plan = retrofitPlan(g, selected)
  expect(plan.tiles).toHaveLength(2)
  expect(plan.links.join('')).toContain('经桥接鼓风机')
  expect(retrofit(g, selected)).toContain('改造完成')
  const backup = restoreJson(stored.get(BACKUP_KEY) ?? '')
  expect(getBuildingAt(backup, x, y)?.legacy).toBe(true)
  expect(getBuildingAt(backup, x + 1, y)?.legacy).toBe(true)
  for (const w of [restoreJson(stored.get(SAVE_KEY) ?? ''), ...(await checkpoint(g))]) {
    expect(getBuildingAt(w, x, y)?.legacy).toBeFalsy()
    expect(getBuildingAt(w, x, y)).toMatchObject({ fluids: { n2: 79, o2: 21 } })
    expect(getBuildingAt(w, x + 1, y)?.legacy).toBeFalsy()
    expect(getBuildingAt(w, x + 3, y)).toMatchObject({ legacy: true, blowMode: 'auto' })
  }
})

it('无法备份时不改动旧机。纯度与放行名单随同一接口旋转', () => {
  const { g, x, y } = experiment()
  const b = createLegacyBuilding('intake', 2)
  setBuildingAt(g, x, y, b)
  g.storage = {
    getItem: () => null,
    setItem: () => {
      throw Error('quota')
    },
  }
  expect(retrofit(g, { x, y, b })).toContain('备份失败')
  expect(b).toMatchObject({ legacy: true, blowMode: 'auto' })
  const v = createBuilding('smelter', 1)
  v.minPurity = { 2: 80 }
  v.portFilters = { 2: ['o2'] }
  rotateBuilding(v)
  expect(v.minPurity).toEqual({ 3: 80 })
  expect(v.portFilters?.[3]).toEqual(['o2'])
})

it('备份成功、主存档写入失败时回滚设备并保留可读取的备份', () => {
  const { g, x, y } = experiment()
  const b = createLegacyBuilding('cell', 1)
  setBuildingAt(g, x, y, b)
  let backup = ''
  g.storage = {
    getItem: () => null,
    setItem(key, value) {
      if (key !== BACKUP_KEY) throw Error('quota')
      backup = value
    },
  }
  expect(retrofit(g, { b, x, y })).toContain('已恢复')
  expect(b.legacy).toBe(true)
  expect(b.circuit).toBeUndefined()
  expect(b.divided).toBeUndefined()
  expect(getBuildingAt(restoreJson(backup), x, y)?.legacy).toBe(true)
})
