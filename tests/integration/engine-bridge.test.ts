import { expect, test } from 'vitest'
import { drySite } from '../../scripts/metric-sites'
import { identical, state } from '../../scripts/perf/compare'
import { randomStream } from '@/core/random'
import { SimulationBridge } from '@/app/engine/bridge'
import { Kernel } from '@/app/engine/kernel'
import {
  snapshot,
  type Endpoint,
  type Request,
  type Answer,
  type Receipt,
  type Verb,
} from '@/app/engine/protocol'
import { placeAt, demolishAt } from '@/world/placement'
import { refreshFreeContracts } from '@/progression/contracts'
import { onSaveRequest, saveGame } from '@/persistence/local'
import { applyCandidate } from '@/persistence/apply'
import { stepSimulation } from '@/simulation/step'
import type { GameEvent } from '@/core/types/game'

// Structured clone is important: an in-memory reference to the DOM-side
// draft would make even an incorrect receipt look like a valid commit.
class Wire implements Endpoint {
  kernel = new Kernel()
  requests: Request[] = []
  ended = false
  onmessage: Endpoint['onmessage'] = null
  onmessageerror: Endpoint['onmessageerror'] = null
  onerror: Endpoint['onerror'] = null
  terminate() {
    this.ended = true
  }
  postMessage(req: Request, transfer: Transferable[]) {
    this.requests.push(structuredClone(req, { transfer }))
  }
  respond() {
    const req = this.requests.shift()!
    return structuredClone(this.kernel.execute(req))
  }
  receive(data: Answer) {
    this.onmessage?.({ data } as MessageEvent<Answer>)
  }
  deliver() {
    const reply = this.respond()
    this.receive(reply)
    return reply
  }
}
function bench(paused = false) {
  const game = drySite(),
    wire = new Wire(),
    stream = randomStream(1298)
  game.runtime.creativeMode = false
  game.runtime.paused = paused
  game.economy.coins = 5000
  game.random = stream.draw
  const events: GameEvent[] = []
  const saves: string[] = []
  game.storage = { getItem: () => null, removeItem: () => {}, setItem: (_, raw) => saves.push(raw) }
  let action: Verb = 'configure'
  game.emit = (e) => {
    if (e.type === 'save') saveGame(game)
    else if (e.type === 'place' || e.type === 'demolish') action = e.type
    else events.push(e)
  }
  let now = 1
  const receipts: Receipt[] = []
  const bridge = new SimulationBridge({
    game,
    stream,
    worker: () => wire,
    now: () => now,
    confirmed: (r) => receipts.push(r),
    save: () => {
      saveGame(game)
    },
  })
  onSaveRequest(game, () => bridge.edit(action, true))
  wire.deliver()
  return {
    game,
    wire,
    bridge,
    saves,
    events,
    receipts,
    stream,
    advance: (n: number) => {
      now += n
    },
  }
}

test('暂停时可在同一步建拆、刷新合同。重复确认不会重复扣费或覆盖存档', async () => {
  const { game, wire, bridge, saves, receipts } = bench(true)
  const start = game.economy.coins
  expect(placeAt(game, 8, 8, 'solar', 1)).toBe(true)
  const cost = start - game.economy.coins
  expect(cost).toBeGreaterThan(0)
  await Promise.resolve()
  const placed = wire.respond()
  demolishAt(game, 8, 8)
  expect(refreshFreeContracts(game)).toBe(true)
  const pending = bridge.settled()
  expect(bridge.pending).toBe(3)
  await Promise.resolve()
  wire.receive(placed)
  wire.receive(placed)
  expect(saves).toHaveLength(0)
  const rest = wire.deliver()
  wire.receive(rest)
  await pending
  expect(bridge.mode).toBe('worker')
  expect(bridge.pending).toBe(0)
  expect(saves).toHaveLength(1)
  expect(receipts.map((r) => r.id)).toEqual([1, 2, 3])
  expect(receipts[0]!.cost).toBe(cost)
  expect(receipts[2]!.cost).toBe(100)
  expect(start - receipts.reduce((sum, r) => sum + r.cost, 0)).toBe(game.economy.coins)
  bridge.frame(5)
  expect(wire.requests).toHaveLength(0)
  expect(bridge.step).toBe(0)
})

test('200ms 延迟内的操作作用于显示步，待确认分支不会泄漏事件或随机数', async () => {
  const { game, wire, bridge, advance, events, stream } = bench()
  bridge.frame(3)
  const future = wire.respond()
  advance(200)
  expect(bridge.waiting).toBe(true)
  refreshFreeContracts(game)
  await Promise.resolve()
  wire.receive(future)
  expect(events.filter((e) => e.type === 'tick')).toHaveLength(0)
  const reference = {
    ...game,
    ...structuredClone(state(game)),
    emit: () => {},
    random: randomStream(stream.cursor()).draw,
  }
  wire.deliver()
  expect(bridge.step).toBe(0)
  expect(bridge.waiting).toBe(false)
  wire.deliver()
  wire.receive(future)
  for (let i = 0; i < 3; i++) stepSimulation(reference, 1 / 30)
  identical(state(game), state(reference), 3, 'rollback')
  expect(events.filter((e) => e.type === 'tick')).toHaveLength(3)
  expect(bridge.mode).toBe('worker')
})

test('暂停、后台和导入新世界会隔离迟到消息，恢复时不偷偷推进', async () => {
  const { game, wire, bridge } = bench()
  bridge.frame(2)
  game.runtime.paused = true
  wire.deliver()
  await Promise.resolve()
  wire.deliver()
  expect(bridge.step).toBe(0)
  game.runtime.paused = false
  bridge.frame(0)
  await Promise.resolve()
  wire.deliver()
  bridge.frame(3, true)
  expect(wire.requests).toHaveLength(0)
  bridge.frame(1)
  const delayed = wire.respond()
  const candidate = drySite()
  candidate.economy.coins = 310
  applyCandidate(game, candidate)
  wire.receive(delayed)
  wire.deliver()
  wire.receive(delayed)
  expect(bridge.step).toBe(0)
  expect(game.economy.coins).toBe(310)
  bridge.frame(1)
  wire.deliver()
  expect(bridge.step).toBe(1)
  expect(bridge.mode).toBe('worker')
})

test.each(['gap', 'snapshot', 'error', 'timeout', 'message', 'ticks'])(
  '未提交的步发生 %s 后在本地只结算一次',
  (fault) => {
    const { game, wire, bridge, advance, events } = bench()
    bridge.frame(4)
    const first = wire.deliver()
    const expected = { ...game, ...structuredClone(state(game)), emit: () => {} }
    bridge.frame(2)
    const late = wire.respond()
    if (late.kind !== 'accepted') throw Error('no result')
    switch (fault) {
      case 'gap':
        wire.receive({ ...late, seq: late.seq + 1 })
        break
      case 'snapshot':
        wire.receive({ ...late, delta: undefined })
        break
      case 'ticks':
        wire.receive({ ...late, events: [] })
        break
      case 'error':
        wire.onerror?.({ preventDefault() {} } as ErrorEvent)
        break
      case 'message':
        wire.onmessageerror?.({} as MessageEvent)
        break
      case 'timeout':
        advance(6000)
        bridge.frame(0)
        break
    }
    wire.receive(first)
    wire.receive(late)
    expect(wire.ended).toBe(true)
    expect(bridge.mode).toBe('local')
    expect(bridge.step).toBe(6)
    expect(events.filter((e) => e.type === 'tick')).toHaveLength(6)
    for (let n = 0; n < 2; n++) stepSimulation(expected, 1 / 30)
    identical(state(expected), state(game), 6, fault)
  },
)

test('线程在收费后失联，只确认一次，无法核对时保留原档并暂停', async () => {
  for (const damaged of [false, true]) {
    const { game, bridge, saves, receipts, wire } = bench()
    refreshFreeContracts(game)
    await Promise.resolve()
    const ack = wire.respond()
    if (damaged) game.economy.coins--
    bridge.checkpointNow()
    wire.receive(ack)
    expect(saves).toHaveLength(damaged ? 0 : 1)
    expect(receipts).toHaveLength(damaged ? 0 : 1)
    expect(game.runtime.paused).toBe(damaged)
    expect(game.runtime.saveStatus).toBe(damaged ? 'protected' : 'ready')
    if (!damaged) expect(game.economy.coins).toBe(4900)
  }
})
test('内核在写入前拒收旧世界、跳号、错误目标步和重复命令', () => {
  const kernel = new Kernel(),
    game = drySite()
  const base = { world: 1, seq: 1, target: 0, cursor: 0, state: snapshot(game) }
  const req: Request = { ...base, kind: 'open', lastOrder: 0 }
  expect(kernel.execute(req).kind).toBe('accepted')
  expect(kernel.execute(req).kind).toBe('rejected')
  const advance: Request = { kind: 'advance', target: 0, world: 1, seq: 2, count: 1, level: 0, speed: 1 }
  for (const bad of [{ world: 0 }, { seq: 1 }, { seq: 3 }, { target: 1 }, { count: 0 }, { count: 15 }])
    expect(kernel.execute({ ...advance, ...bad }).kind).toBe('rejected')
  const order = {
    id: 1,
    action: 'place' as const,
    target: 0,
    before: game.economy.coins,
    after: game.economy.coins,
  }
  expect(kernel.execute({ ...base, seq: 2, kind: 'edit', orders: [order, order] }).kind).toBe('rejected')
  expect(kernel.execute(advance).kind).toBe('accepted')
})

test('成组确认有任意一笔费用错误时不提交前缀，停止写入并结束等待', async () => {
  const { game, bridge, wire, saves, receipts, advance } = bench(true)
  refreshFreeContracts(game)
  refreshFreeContracts(game)
  await Promise.resolve()
  const bad = wire.respond()
  if (bad.kind !== 'accepted' || bad.receipts.length !== 2) throw Error('missing commands')
  bad.receipts[1]!.cost++
  const pending = bridge.settled()
  wire.receive(bad)
  await pending
  advance(500)
  expect(bridge.waiting).toBe(false)
  expect(bridge.pending).toBe(0)
  expect(receipts).toHaveLength(0)
  expect(saves).toHaveLength(0)
  expect(game.runtime.saveStatus).toBe('protected')
  game.runtime.paused = false
  bridge.frame(3)
  expect(game.runtime.paused).toBe(true)
  expect(bridge.step).toBe(0)
})

test('同一提交步反复变速与暂停只传时钟参数，夹杂施工时再发完整事务', async () => {
  const { game, wire, bridge, receipts, saves } = bench()
  game.runtime.paused = true
  bridge.edit('clock', true)
  game.runtime.speedMult = 2
  bridge.edit('clock')
  await Promise.resolve()
  const edit = wire.requests[0]!
  expect(edit).toMatchObject({ kind: 'edit', clock: { paused: true, speedMult: 2 } })
  expect(edit).not.toHaveProperty('state')
  wire.deliver()
  expect(receipts).toHaveLength(2)
  expect(saves).toHaveLength(1)
  expect(bridge.step).toBe(0)
  expect(placeAt(game, 8, 8, 'solar', 1)).toBe(true)
  game.runtime.paused = false
  bridge.edit('clock')
  await Promise.resolve()
  expect(wire.requests[0]).toHaveProperty('state')
  wire.deliver()
  bridge.frame(2)
  wire.deliver()
  expect(bridge.step).toBe(2)
  expect(bridge.mode).toBe('worker')
  expect(receipts).toHaveLength(4)
})

test.each(['continue', 'build', 'pause', 'lost', 'crash', 'swap'])(
  '两个待确认批次保持提交顺序，操作只作用于可见步 · %s',
  async (mode) => {
    const { game, bridge, wire, saves, events, receipts, stream } = bench()
    bridge.frame(2)
    bridge.frame(1)
    // No third packet may be sent while two snapshots are in transit.
    bridge.frame(1)
    expect(wire.requests.map((r) => r.target)).toEqual([0, 2])
    const first = wire.respond(),
      second = wire.respond()
    if (mode === 'build') {
      expect(placeAt(game, 8, 8, 'solar', 1)).toBe(true)
      await Promise.resolve()
    } else if (mode === 'pause') {
      game.runtime.paused = true
      bridge.frame(0)
      await Promise.resolve()
    }
    const expected = {
      ...game,
      ...structuredClone(state(game)),
      emit: () => {},
      random: randomStream(stream.cursor()).draw,
    }
    if (mode === 'crash') wire.onerror?.({ preventDefault() {} } as ErrorEvent)
    if (mode === 'lost') wire.receive(second)
    if (mode === 'swap') {
      const g = drySite()
      g.economy.coins = 245
      applyCandidate(game, g)
      wire.receive(first)
      wire.receive(second)
      wire.deliver()
      expect(bridge.step).toBe(0)
      expect(game.economy.coins).toBe(245)
      expect(bridge.mode).toBe('worker')
      return
    }
    wire.receive(first)
    wire.receive(second)
    if (mode === 'build' || mode === 'pause') {
      expect(bridge.step).toBe(0)
      expect(saves).toHaveLength(0)
      expect(wire.requests[0]).toMatchObject({ kind: 'edit', target: 0, discard: first.seq })
    }
    for (let i = 0; wire.requests.length && i < 10; i++) {
      expect(wire.requests.length).toBeLessThanOrEqual(2)
      wire.deliver()
    }
    const steps = mode === 'pause' ? 0 : 4
    for (let i = 0; i < steps; i++) stepSimulation(expected, 1 / 30)
    expect(bridge.mode).toBe(mode === 'crash' || mode === 'lost' ? 'local' : 'worker')
    expect(bridge.step).toBe(steps)
    expect(bridge.busy).toBe(false)
    identical(state(expected), state(game), steps, mode)
    expect(events.filter((e) => e.type === 'tick')).toHaveLength(steps)
    expect(saves.length).toBe(mode === 'build' ? 1 : 0)
    if (mode === 'build') expect(receipts).toEqual([{ id: 1, step: 0, cost: 5000 - game.economy.coins }])
  },
)

test.each(['normal', 'more', 'pause', 'crash'])('每帧编辑时仍提交已到期的生产步 · %s', async (mode) => {
  const { game, bridge, wire, events, receipts, saves } = bench()
  const start = game.economy.coins
  expect(placeAt(game, 8, 8, 'solar', 1)).toBe(true)
  await Promise.resolve()
  wire.deliver()
  expect(bridge.step).toBe(0)
  bridge.frame(1)
  const old = wire.respond()
  expect(demolishAt(game, 8, 8)).toBe(true)
  await Promise.resolve()
  expect(wire.requests[0]).toMatchObject({ kind: 'edit', after: { count: 1 }, target: 0 })
  const newer = wire.respond()
  wire.receive(old)
  if (mode === 'more') {
    expect(placeAt(game, 10, 10, 'belt', 1)).toBe(true)
    await Promise.resolve()
  } else if (mode === 'pause') {
    game.runtime.paused = true
    bridge.frame(0)
    await Promise.resolve()
  } else if (mode === 'crash') wire.onerror?.({ preventDefault() {} } as ErrorEvent)
  wire.receive(newer)
  if (mode === 'more' || mode === 'pause') {
    expect(bridge.step).toBe(0)
    expect(wire.requests[0]).toMatchObject({ kind: 'edit', target: 0, discard: newer.seq })
    wire.deliver()
  }
  const steps = mode === 'pause' ? 0 : 1
  expect(bridge.step).toBe(steps)
  expect(events.filter((e) => e.type === 'tick')).toHaveLength(steps)
  expect(bridge.mode).toBe(mode === 'crash' ? 'local' : 'worker')
  expect(start - receipts.reduce((sum, r) => sum + r.cost, 0)).toBe(game.economy.coins)
  expect(receipts.every((r) => r.step === 0)).toBe(true)
  expect(saves).toHaveLength(2)
  expect(bridge.busy).toBe(false)
})

test.each(['commit', 'omit', 'repeat', 'crash', 'edit', 'pause'])(
  '连续施工的费用可先于下一模拟步确认，延迟和失联不重放 · %s',
  async (mode) => {
    const { game, bridge, wire, events, receipts, saves } = bench()
    const start = game.economy.coins
    expect(placeAt(game, 8, 8, 'solar', 1)).toBe(true)
    await Promise.resolve()
    wire.deliver()
    bridge.frame(1)
    const obsolete = wire.respond()
    expect(demolishAt(game, 8, 8)).toBe(true)
    await Promise.resolve()
    const request = wire.requests.shift()!
    expect(request).toMatchObject({ kind: 'edit', after: { count: 1 } })
    let seen = 0
    const result = wire.kernel.execute(request, (message) => {
      seen++
      if (mode === 'omit') return
      wire.receive(structuredClone(message))
      if (mode === 'repeat') wire.receive(structuredClone(message))
      expect(bridge.step).toBe(0)
      expect(bridge.pending).toBe(0)
      expect(receipts).toHaveLength(2)
      expect(saves).toHaveLength(2)
      expect(events.some((e) => e.type === 'tick')).toBe(false)
    })
    expect(seen).toBe(1)
    wire.receive(obsolete)
    if (mode === 'crash') wire.onerror?.({ preventDefault() {} } as ErrorEvent)
    if (mode === 'edit') {
      expect(placeAt(game, 10, 10, 'belt', 1)).toBe(true)
      await Promise.resolve()
    }
    if (mode === 'pause') {
      game.runtime.paused = true
      bridge.frame(0)
      await Promise.resolve()
    }
    wire.receive(structuredClone(result))
    while (wire.requests.length) wire.deliver()
    expect(bridge.step).toBe(mode === 'pause' ? 0 : 1)
    expect(bridge.pending).toBe(0)
    expect(events.filter((e) => e.type === 'tick')).toHaveLength(bridge.step)
    expect(saves).toHaveLength(mode === 'edit' ? 3 : 2)
    expect(receipts).toHaveLength(mode === 'edit' || mode === 'pause' ? 3 : 2)
    expect(new Set(receipts.map((r) => r.id)).size).toBe(receipts.length)
    expect(start - receipts.reduce((sum, r) => sum + r.cost, 0)).toBe(game.economy.coins)
    expect(bridge.mode).toBe(mode === 'crash' ? 'local' : 'worker')
  },
)
