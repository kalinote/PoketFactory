import { expect, it } from 'vitest'
import { BUILDING_GUIDES } from '@/data/guide/buildings'
import { MACHINE_SPECS } from '@/data/guide/wiki'
import { categories } from '@/data/tools'
import { BUILDING_NAMES, isBuildable } from '@/data/buildings'
import { ITEMS } from '@/data/items'
import { FLUIDS } from '@/data/fluids'
import { GUIDE_RECIPES } from '@/ui/guide/recipeCatalog'
import { renderPhaseCurveSvg } from '@/ui/guide/phaseCurve'

it('指南沿用建造目录的分类、排序与设备全名', () => {
  for (const [key, group] of Object.entries(categories)) {
    const entries = BUILDING_GUIDES.filter((entry) => entry.cat === key)
    expect(entries.map((entry) => [entry.k, entry.name, entry.catName])).toEqual(
      group.items.map((id) => [id, BUILDING_NAMES[id], group.label]),
    )
  }
})

it('建筑指南引用的图块必须位于蓝图里，每个坐标只有一个建筑', () => {
  const ids = BUILDING_GUIDES.map((entry) => entry.k)
  expect(new Set(ids)).toEqual(new Set(Object.values(categories).flatMap((c) => c.items)))
  expect(new Set(ids).size).toBe(ids.length)
  expect(new Set(MACHINE_SPECS.map((machine) => machine.k))).toEqual(new Set(ids))
  for (const { bp } of BUILDING_GUIDES) {
    const positions = new Set()
    for (const { c, r, type } of bp.tiles) {
      expect(type === 'hub' || isBuildable(type), bp.title + ' ' + type).toBe(true)
      expect(c, bp.title).toBeGreaterThanOrEqual(0)
      expect(c, bp.title).toBeLessThan(bp.cols)
      expect(r, bp.title).toBeGreaterThanOrEqual(0)
      expect(r, bp.title).toBeLessThan(bp.rows)
      positions.add(`${c},${r}`)
    }
    expect(positions.size, bp.title).toBe(bp.tiles.length)
  }
})

it('配方卡 ID 唯一，产物、原料均可查表，配方链不递归引用自身', () => {
  expect(new Set(GUIDE_RECIPES.map((r) => r.id)).size).toBe(GUIDE_RECIPES.length)
  const check = (key: string, chain: string[]) => {
    expect(ITEMS[key], key).toBeDefined()
    expect(chain).not.toContain(key)
    const recipe = GUIDE_RECIPES.find((r) => r.output === key)
    for (const input of Object.keys(recipe?.inputs ?? {})) check(input, [...chain, key])
  }
  for (const r of GUIDE_RECIPES) {
    if (r.output) check(r.output, [])
    for (const input of Object.keys(r.inputs)) expect(ITEMS[input], input).toBeDefined()
  }
})

it('百科相图能处理所有现有流体和固体，不生成无效曲线坐标', () => {
  for (const [key, def] of Object.entries(FLUIDS))
    expect(renderPhaseCurveSvg('fluid', key, def)).not.toMatch(/NaN|Infinity/)
  for (const [key, def] of Object.entries(ITEMS))
    expect(renderPhaseCurveSvg('solid', key, def)).not.toMatch(/NaN|Infinity/)
  expect(renderPhaseCurveSvg('fluid', 'water', FLUIDS.water)).toContain('<svg')
})

it('排液口与排气口在流体目录中相邻，指南和百科采用同样的名称与分类', () => {
  const fluid = categories.fluid!.items
  expect(fluid.slice(-2)).toEqual(['vent', 'steam_trap'])
  expect(categories.heat!.items).not.toContain('steam_trap')
  expect(BUILDING_NAMES.steam_trap).toBe('排液口')
  for (const k of fluid) {
    expect(BUILDING_GUIDES.find((entry) => entry.k === k)).toMatchObject({ cat: 'fluid', catName: '流体' })
  }
  for (const k of ['vent', 'steam_trap'] as const) {
    expect(MACHINE_SPECS.find((entry) => entry.k === k)).toMatchObject({
      cat: '流体',
      name: BUILDING_NAMES[k],
    })
  }
})
