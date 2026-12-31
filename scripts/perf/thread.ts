import { SimulationBridge } from '@/app/engine/bridge'
import type { Endpoint, Receipt, Verb } from '@/app/engine/protocol'
import { drySite } from '../metric-sites'
import { identical, receipts, state } from './compare'
import { setupStarterFactory } from '@/world/starter'
import { restoreJson } from '@/persistence/json/restore'
import { serializeGame } from '@/persistence/json/serialize'
import { cellId } from '@/world/space/geometry'
import { editSpace } from '@/world/space/edit'
import { addLiquid } from '@/simulation/space/matter'
import { stepSimulation } from '@/simulation/step'
import { randomStream } from '@/core/random'
import { refreshFreeContracts } from '@/progression/contracts'
import { applyCandidate } from '@/persistence/apply'
import { createGame } from '@/core/state'
import type { GameEvent, GameState } from '@/core/types/game'
import { placeAt, demolishAt } from '@/world/placement'

type Mode = 'main' | 'local' | 'worker' | 'crash'
function make(mode: Mode, create: () => Endpoint) {
  const game = drySite(),
    stream = randomStream(7621)
  game.random = stream.draw
  game.economy.coins = 5000
  game.runtime.creativeMode = false
  const events: GameEvent[] = [],
    orders: Receipt[] = []
  game.emit = (e) => events.push(e)
  let port: Endpoint | undefined
  let wake: (() => void) | undefined
  let failure = false
  const saves: number[] = []
  const bridge =
    mode === 'main'
      ? undefined
      : new SimulationBridge({
          game,
          stream,
          worker: () => {
            if (mode === 'local') throw Error('worker unavailable')
            return (port = create())
          },
          save: () => saves.push(game.economy.coins),
          confirmed: (r) => orders.push(r),
          failed: () => {
            failure = true
            wake?.()
          },
          report: () => wake?.(),
        })
  const advance = async (n: number) => {
    if (!bridge) {
      for (let i = 0; i < n; i++) stepSimulation(game, 1 / 30)
      return
    }
    const target = bridge.step + n
    bridge.frame(n)
    while (bridge.step !== target) {
      if (failure || bridge.step > target) throw Error('bad committed step in ' + mode)
      await new Promise<void>((done) => {
        wake = done
      })
      wake = undefined
    }
  }
  return {
    mode,
    game,
    bridge,
    stream,
    events,
    orders,
    advance,
    saves,
    crash: () => port?.onerror?.({ preventDefault() {} } as ErrorEvent),
  }
}
export async function replay(count: number, create: () => Endpoint) {
  const ref = make('main', create)
  const users = [ref, make('local', create), make('worker', create), make('crash', create)]
  let n = 0,
    eventCount = 0,
    checks = 0,
    ticks = 0,
    commands = 0
  const cut = Math.floor(count / 5)
  const breakAt = Math.floor(count * 0.7)
  function verify(full = false) {
    for (const user of users.slice(1)) {
      identical(ref.events, user.events, n, user.mode + ' events')
      identical(ref.stream.cursor(), user.stream.cursor(), n, user.mode + ' cursor')
      identical(receipts(ref.game), receipts(user.game), n, user.mode + ' ledger')
      if (full) identical(state(ref.game), state(user.game), n, user.mode + ' replica')
    }
    if (full) checks++
    ticks += ref.events.filter((e) => e.type === 'tick').length
    eventCount += ref.events.length
    for (const user of users) user.events.length = 0
  }
  const run = async (verb: Verb, op: (g: GameState) => unknown) => {
    for (const user of users) {
      op(user.game)
      user.bridge?.edit(verb, true)
    }
    await Promise.all(users.map((u) => u.bridge?.settled()))
    commands++
    verify(true)
  }
  const pause = async (paused: boolean) => {
    for (const u of users) {
      u.game.runtime.paused = paused
      u.bridge?.frame(0)
    }
    await Promise.all(users.map((u) => u.bridge?.settled()))
    commands++
    verify(true)
  }
  try {
    await pause(true)
    await run('place', (g) => {
      if (!placeAt(g, 7, 7, 'solar', 1)) throw Error('placement rejected')
    })
    await run('demolish', (g) => demolishAt(g, 7, 7))
    const undo = new Map<GameState, () => boolean>()
    await run('terrain', (g) => {
      const change = editSpace(g, [{ action: 'dig', cell: cellId(10, 12, -1) }])
      if (!change.ok || !change.undo) throw Error('terrain rejected')
      undo.set(g, change.undo)
    })
    await run('undo', (g) => {
      if (!undo.get(g)?.()) throw Error('undo failed')
    })
    undo.clear()
    await run('terrain', (g) => {
      const id = cellId(12, 12, -1)
      if (!editSpace(g, [{ action: 'dig', cell: id }]).ok) throw Error('terrain rejected')
      addLiquid(g.world.space, id, { water: 1000, carbonated_water: 0.0001 }, 83)
    })
    await run('contract', (g) => refreshFreeContracts(g))
    await pause(false)
    const factory = createGame({ random: () => 0.25 })
    setupStarterFactory(factory, 'F-2026')
    const imported = restoreJson(JSON.stringify(serializeGame(factory)))
    const stride = Math.max(30, Math.floor(count / 24))
    const boundaries = [
      ...new Set([cut, breakAt, count, ...Array.from({ length: 24 }, (_, i) => (i + 1) * stride)]),
    ]
      .filter((x) => x <= count)
      .sort((a, b) => a - b)
    for (const end of boundaries) {
      while (n < end) {
        const batch = Math.min(6 * ref.game.runtime.speedMult, end - n, 30 - (n % 30))
        await Promise.all(users.map((user) => user.advance(batch)))
        n += batch
        verify(n % 30 === 0 || n === end)
      }
      if (end === count) break
      if (end === cut) {
        await pause(true)
        for (const u of users) {
          applyCandidate(u.game, { ...imported, ...structuredClone(state(imported)) })
          u.bridge?.frame(0)
        }
        verify(true)
        await pause(false)
      }
      if (end === breakAt) users[3]!.crash()
      await run('clock', (g) => {
        g.runtime.speedMult = g.runtime.speedMult === 1 ? 2 : 1
      })
    }
    const local = users[1]!
    for (const u of users.slice(1)) {
      if (
        u.orders.length !== commands ||
        u.bridge?.pending ||
        u.bridge?.mode !== (u.mode === 'worker' ? 'worker' : 'local')
      )
        throw Error('unexpected mode or missing order ' + u.mode + ' ' + u.orders.length + '/' + commands)
      identical(local.orders, u.orders, n, 'receipts')
      identical(local.saves, u.saves, n, 'saves')
    }
    if (ticks !== count) throw Error('lost tick')
    return {
      steps: n,
      events: eventCount,
      ticks,
      commands,
      checks,
      receipts: local.orders,
      saves: local.saves.length,
      modes: users.map((u) => u.mode),
      cursor: ref.stream.cursor(),
      exact: true,
    }
  } finally {
    for (const u of users) u.bridge?.stop()
  }
}
