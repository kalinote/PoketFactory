import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { getBuildingAt } from '@/world/grid'
import { decodeAndApplySaveString } from '@/persistence/codec/decode'
import { stepSimulation } from '@/simulation/step'
import { getLiquidTotal } from '@/simulation/fluid/properties'
import code from '../../docs/examples/steam-distillation.txt?raw'

test.each(['正常', '无水', '无煤', '断热'])(
  '十件式蒸汽联供蒸馏 · %s',
  async (mode) => {
    const game = createGame()
    await decodeAndApplySaveString(game, code.trim())
    const at = (x: number, y = 19) => getBuildingAt(game, x, y)
    const furnace = at(22),
      tank = at(22, 20),
      gen = at(23),
      wall = at(25),
      cold = at(27)
    if (
      furnace?.type !== 'furnace' ||
      tank?.type !== 'tank' ||
      gen?.type !== 'turbine' ||
      wall?.type !== 'heat_pipe' ||
      cold?.type !== 'tank'
    )
      throw Error('案例布局不完整')
    expect(game.world.grid.flat().filter(Boolean)).toHaveLength(10)
    expect(furnace.legacy).toBeFalsy()
    const fuel = furnace.fuelBuf
    const water = tank.fluids
    if (mode === '无水') tank.fluids = {}
    if (mode === '无煤') furnace.fuelBuf = []
    if (mode === '断热') wall.closedMask = 2
    function run(seconds: number) {
      let sum = 0
      for (let i = 0; i < seconds * 30; i++) {
        stepSimulation(game, 1 / 30)
        sum += gen?.type === 'turbine' ? gen.genKW : 0
      }
      return sum / (seconds * 30)
    }
    run(30)
    const mean = run(30)
    const liquid = getLiquidTotal(cold.fluids)
    if (mode === '无水' || mode === '无煤') expect(mean).toBe(0)
    else expect(mean).toBeCloseTo(120, 0)
    if (mode === '正常') {
      expect(liquid).toBeGreaterThan(6)
      expect((cold.fluids.ch3oh ?? 0) / liquid).toBeGreaterThan(0.6)
    } else {
      expect(liquid).toBe(0)
      if (mode === '无水') tank.fluids = water
      if (mode === '无煤') furnace.fuelBuf = fuel
      if (mode === '断热') wall.closedMask = 0
      expect(run(35)).toBeGreaterThan(20)
      expect(cold.fluids.ch3oh).toBeGreaterThan(0)
    }
  },
  120000,
)
