import { ventilatedRoom } from '../support/ventilated-room'
import { expect, test } from 'vitest'
import { createGame } from '@/core/state'
import { AREA, MIX_STEP, UPPER_AIR, createAtmosphere } from '@/data/atmosphere'
import { COLS } from '@/data/balance'
import { advanceTrace, startTrace } from '@/rendering/flow-traces'

const id = 14 * COLS + 11
function wind(speed: number, offset = 0) {
  const game = createGame()
  game.world.atmosphere = createAtmosphere(ventilatedRoom())
  const speeds = new Float64Array(AREA).fill(Math.abs(speed))
  game.world.atmosphere.flows.set(id + offset, {
    dx: 2 * MIX_STEP * speed,
    dy: 0,
    rise: 0,
    incoming: 0,
    outgoing: 0,
    outsideIn: 0,
    outsideOut: 0,
  })
  return { game, speeds }
}

test('水平净流向决定光迹方向，流量决定速度，帧率不改变行程', () => {
  function move(speed: number, frames: number) {
    const { game, speeds } = wind(speed)
    const t = startTrace(id, 1)
    const start = t.x
    for (let i = 0; i < frames; i++) expect(advanceTrace(game, t, speeds, 0, 0.03 / frames)).toBe(true)
    expect(t.y).toBe(t.tailY)
    expect(Math.sign(t.x - t.tailX)).toBe(Math.sign(speed))
    return t.x - start
  }
  expect(move(1200, 1)).toBeCloseTo(move(1200, 3), 8)
  expect(move(1200, 1)).toBeGreaterThan(move(10, 1))
  expect(move(-1200, 1)).toBeLessThan(0)
})

test('上下层光迹独立，静风、过期和厂房隔墙会截断光迹', () => {
  const { game, speeds } = wind(1600, UPPER_AIR)
  const t = startTrace(id, 2)
  expect(advanceTrace(game, t, speeds, 0, 0.04)).toBe(false)
  expect(advanceTrace(game, t, speeds, UPPER_AIR, 0.02)).toBe(true)
  expect(advanceTrace(game, { ...t, life: 0 }, speeds, UPPER_AIR, 0.04)).toBe(false)
  t.x = 11.99
  expect(advanceTrace(game, t, speeds, UPPER_AIR, 0.04)).toBe(false)
  expect(t.x).toBe(11.99)
  const calm = wind(0)
  expect(advanceTrace(calm.game, t, calm.speeds, 0, 0.04)).toBe(false)
})

test('转向和反向送风后光迹立即跟随新方向，通透格之间可连续移动', () => {
  const { game, speeds } = wind(1600)
  const f = game.world.atmosphere.flows.get(id)!
  const t = startTrace(id, 3)
  f.dy = -f.dx
  f.dx = 0
  expect(advanceTrace(game, t, speeds, 0, 0.02)).toBe(true)
  expect(t.y).toBeLessThan(t.tailY)
  f.dy = -f.dy
  expect(advanceTrace(game, t, speeds, 0, 0.01)).toBe(true)
  expect(t.y).toBeGreaterThan(t.tailY)
  t.y = 14.99
  expect(advanceTrace(game, t, speeds, 0, 0.04)).toBe(true)
  expect(t.y).toBeGreaterThan(15)
})
