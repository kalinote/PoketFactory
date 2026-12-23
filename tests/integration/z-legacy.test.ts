import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import type { GameState } from '@/core/types/game'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { getFluidTotal, getLiquidTotal } from '@/simulation/fluid/properties'
import { sampleAir } from '@/simulation/environment/air'
import { stepSimulation } from '@/simulation/step'
import { getBuildingAt, getObstacle, getOre, isHub } from '@/world/grid'
import { cellId, DOWN } from '@/world/space/geometry'
import { checkpoint } from './experiment'
import { build, run } from './z-helpers'
import { measureMembrane } from '../regression/production-lines'
import old from '../../docs/examples/waste-distillation.txt?raw'
import steam from '../../docs/examples/steam-distillation.txt?raw'
import oxygen from '../../docs/examples/air-enrichment.txt?raw'

// Do the first spatial edit far from the old lines. Check real output on
// each side of a migration, not just a successful parse of their files.
function upgrade(g: GameState) {
  for (let y = 1; y < 8; y++)
    for (let x = 1; x < 8; x++) {
      if (getObstacle(g, x, y) || getBuildingAt(g, x, y) || isHub(g, x, y) || getOre(g, x, y)) continue
      return build(g, [
        { action: 'panel', cell: cellId(x, y, 0), dir: DOWN, material: 'iron', fitting: 'wall' },
      ]).cost
    }
  throw Error('缺少地表空地')
}
function baseline(g: GameState) {
  return {
    seed: g.world.mapSeed,
    ores: g.world.ores,
    terrain: g.world.obstacles,
    hub: [...g.world.hubTiles],
    features: g.world.grid.flat().map((b) => b && [b.type, b.dir, !!b.legacy]),
    coins: g.economy.coins,
    stage: g.progress.stageIndex,
  }
}
test.each([
  ['旧厂蒸馏', old, 24, 21],
  ['蒸汽余热', steam, 27, 19],
  ['空气富集', oxygen, 24, 20],
] as const)(
  'Z-1 旧版案例 %s 在启用空间后和两种读档后保留布局、库存与产出',
  async (name, code, x, y) => {
    const g = createGame()
    await decodeAndApplySaveString(g, code.trim())
    const before = baseline(g)
    const target = getBuildingAt(g, x, y)
    const fluids = target?.type === 'tank' ? { ...target.fluids } : undefined
    const cost = upgrade(g)
    expect(cost).toBe(g.runtime.creativeMode ? 0 : 2)
    before.coins -= cost
    for (const copy of await checkpoint(g)) {
      expect(baseline(copy)).toEqual(before)
      expect(copy.world.space.liquids.size).toBe(0)
      const b = getBuildingAt(copy, x, y)
      if (name === '空气富集') {
        if (b?.type !== 'membrane') throw Error('膜分离器丢失')
        run(copy, 4)
        const local = sampleAir(copy, 20, 20).fractions.o2 ?? 0
        const out = measureMembrane(b, (dt) => stepSimulation(copy, dt), getFluidTotal, 8)
        expect(out.rate).toBeGreaterThan(10)
        expect(out.oxygen).toBeGreaterThan(local + 0.1)
        expect(out.tail).toBeLessThan(local)
      } else {
        if (b?.type !== 'tank') throw Error('接收罐丢失')
        expect(b.fluids).toEqual(fluids)
        if (name === '旧厂蒸馏') {
          expect(getBuildingAt(copy, 21, 21)?.type).toBe('placeholder')
          run(copy, 20)
          expect(getBuildingAt(copy, 21, 21)?.energy).toBeUndefined()
          continue
        }
        const initial = getLiquidTotal(b.fluids)
        run(copy, 60)
        const collected = getLiquidTotal(b.fluids)
        expect(collected - initial).toBeGreaterThan(6)
        expect((b.fluids.ch3oh ?? 0) / collected).toBeGreaterThan(0.6)
        if (name === '蒸汽余热')
          expect(getBuildingAt(copy, 23, 19)).toMatchObject({ type: 'turbine', genKW: 120 })
      }
    }
  },
  150000,
)
