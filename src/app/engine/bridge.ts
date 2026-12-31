import type { GameState } from '@/core/types/game'
import type { randomStream } from '@/core/random'
import { Kernel, certify, checkpoint } from './kernel'
import { applyDelta } from './projection'
import {
  snapshot,
  type Accepted,
  type Answer,
  type Endpoint,
  type Order,
  type Receipt,
  type Request,
  type Verb,
} from './protocol'

export interface Metrics {
  mode: 'worker' | 'local'
  step: number
  count: number
  world: number
  command: number
  compute: number
  post: number
  encode: number
  apply: number
  bytes: number
  transferred: number
  latency: number
  queue: number
  age: number
}
interface Options {
  game: GameState
  stream: ReturnType<typeof randomStream>
  worker?: () => Endpoint
  now?: () => number
  report?: (metrics: Metrics) => void
  confirmed?: (receipt: Receipt, ms: number) => void
  save?: (replace: boolean) => void
  failed?: () => void
  pendingChanged?: (pending: boolean) => void
}
type Flight = { request: Request; sent: number; post: number }
type Queued = Order & { since: number }

// Every committed step ends with exactly one tick. Detect a partial
// delivery before touching the recovery replica or emitting side effects.
function complete(req: Request, reply: Accepted) {
  if (!Number.isFinite(reply.cursor)) return false
  if (req.kind !== 'advance')
    return !reply.events.length && reply.receipts.length === (req.kind === 'edit' ? req.orders.length : 0)
  if (reply.receipts.length) return false
  let next = req.target + 1
  for (const { step, event } of reply.events) {
    if (step !== next) return false
    if (event.type === 'tick') next++
  }
  return next === reply.step + 1
}

// Single outstanding transaction. Unconfirmed advances are speculative:
// a gesture always addresses the last displayed, committed step. Only a
// receipt can publish effects, persist the draft, or advance that step.
export class SimulationBridge {
  private readonly options: Options
  private readonly game: GameState
  private readonly now: () => number
  private worker?: Endpoint
  private local?: Kernel
  private flight?: Flight
  private world = 0
  private seq = 0
  private order = 0
  private confirmedOrder = 0
  private queue: Queued[] = []
  private discard?: number
  private origin?: GameState['world']['space']
  private buffer?: ArrayBuffer
  private needSave = false
  private replace = false
  private owed = 0
  private emitting = false
  private suspended = false
  private paused = false
  private stopped = false
  private blocked = false
  private confirmed: ReturnType<typeof checkpoint>
  private requested = false
  private completedAt = 0
  private perStep = 0
  private listeners: (() => void)[] = []
  settled() {
    if (!this.queue.length || this.blocked || this.stopped) return
    return new Promise<void>((done) => this.listeners.push(done))
  }
  private announced = false
  private announce(value: boolean) {
    if (this.announced === value) return
    this.announced = value
    this.options.pendingChanged?.(value)
  }
  private release() {
    this.announce(false)
    if (this.listeners.length) for (const done of this.listeners.splice(0)) done()
  }
  // pagehide may be the last task before the browser tears down workers.
  checkpointNow() {
    if (this.stopped || this.blocked || !this.queue.length) return
    if (this.worker) this.recover()
    else {
      this.requested = false
      this.flush()
    }
  }
  step = 0
  constructor(options: Options) {
    this.options = options
    this.now = options.now ?? (() => performance.now())
    this.game = options.game
    this.confirmed = checkpoint(this.game, 0, 0, 0)
    try {
      this.worker = options.worker?.()
      if (this.worker) {
        this.worker.onmessage = (e) => {
          const started = this.options.report ? this.now() : undefined
          this.receive(e.data, started)
        }
        this.worker.onerror = (e) => {
          e.preventDefault()
          this.recover()
        }
        this.worker.onmessageerror = () => this.recover()
      }
    } catch {
      this.terminate()
    }
    if (!this.worker) this.local = new Kernel(true)
    this.open()
  }
  get mode() {
    return this.worker ? ('worker' as const) : ('local' as const)
  }
  get busy() {
    return !this.stopped && (!!this.flight || !!this.queue.length)
  }
  get snapshotAge() {
    return Math.max(0, this.now() - this.completedAt)
  }
  get publishing() {
    return this.emitting
  }
  get waiting() {
    if (this.blocked || this.stopped) return false
    const since = this.queue[0]?.since ?? this.flight?.sent
    return since !== undefined && this.now() - since > 100
  }
  get pending() {
    return this.queue.length
  }
  private open() {
    if (!this.worker && !this.local) this.local = new Kernel(true)
    this.perStep = 0
    this.world++
    this.seq = this.order = this.confirmedOrder = this.owed = this.step = 0
    this.release()
    this.queue.length = 0
    this.discard = this.buffer = this.flight = undefined
    this.origin = this.game.world.space
    this.needSave = this.replace = this.blocked = false
    this.paused = this.game.runtime.paused
    this.completedAt = this.now()
    this.confirmed = checkpoint(this.game, 0, 0, 0)
    this.send({
      kind: 'open',
      world: this.world,
      seq: ++this.seq,
      target: 0,
      state: snapshot(this.game),
      lastOrder: 0,
      cursor: this.options.stream.cursor(),
    })
  }
  // Invoked at a UI command boundary, after the existing placement,
  // purchase, refund or configuration validator has built its projection.
  edit(action: Verb = 'configure', persist = false, replace = false) {
    if (this.emitting || this.stopped) return false
    if (this.origin !== this.game.world.space) this.open()
    if (this.blocked) return true
    if (action === 'clock') {
      this.paused = this.game.runtime.paused
      if (this.paused) this.owed = 0
    }
    const before = this.queue.at(-1)?.after ?? this.confirmed.coins
    this.queue.push({
      id: ++this.order,
      action,
      target: this.step,
      before,
      after: this.game.economy.coins,
      since: this.now(),
    })
    this.announce(true)
    this.needSave ||= persist
    this.replace ||= replace
    // A DOM handler may finish several dependent writes (e.g. a route
    // and its port masks). Freeze them together when the handler returns.
    if (!this.requested) {
      this.requested = true
      queueMicrotask(() => {
        this.requested = false
        this.flush()
      })
    }
    return true
  }
  frame(steps: number, hidden = false) {
    if (this.stopped) return
    this.suspended = hidden
    this.sync()
    if (this.blocked) return
    if (this.paused) this.owed = 0
    else if (!hidden) this.owed = Math.min(this.owed + steps, 6 * this.game.runtime.speedMult)
    // A blocked browser may suspend the worker in the background. A
    // foreground hang resumes locally from the last consistent mirror.
    if (!hidden && this.flight && this.now() - this.flight.sent > 5000) this.recover()
    this.flush()
  }
  private sync() {
    if (this.game.world.space !== this.origin) this.open()
    if (this.blocked) {
      this.game.runtime.paused = true
      return
    }
    if (this.paused !== this.game.runtime.paused) this.edit('clock')
  }
  private flush() {
    if (this.stopped || this.blocked || this.flight || this.requested) return
    if (this.queue.length) {
      const discard = this.discard
      this.discard = undefined
      const command = {
        kind: 'edit' as const,
        seq: ++this.seq,
        world: this.world,
        target: this.step,
        orders: this.queue.slice(),
        cursor: this.options.stream.cursor(),
      }
      if (discard === undefined && command.orders.every((o) => o.action === 'clock')) {
        const { speedMult, paused } = this.game.runtime
        this.send({ ...command, clock: { speedMult, paused } })
      } else this.send({ ...command, state: snapshot(this.game), discard })
      return
    }
    if (this.paused || this.suspended || !this.owed) return
    // A heavy batch still uses the fixed step. Limit the number of steps
    // per packet so that the next edit need not wait behind six expensive
    // floods. Never fast-forward the step counter to catch up.
    const size = this.worker && this.perStep ? Math.max(1, Math.floor(45 / this.perStep)) : 12
    const count = Math.min(this.owed, 6 * this.game.runtime.speedMult, size)
    this.owed -= count
    const buffer = this.buffer
    this.buffer = undefined
    this.send({
      kind: 'advance',
      seq: ++this.seq,
      world: this.world,
      target: this.step,
      count,
      level: this.game.world.level,
      speed: this.game.runtime.speedMult,
      buffer,
    })
  }
  private send(request: Request) {
    const sent = this.now()
    this.flight = { request, sent, post: 0 }
    if (this.local) {
      try {
        this.receive(this.local.execute(request))
      } catch {
        this.protect()
      }
    } else {
      try {
        const transfer = request.kind === 'advance' && request.buffer ? [request.buffer] : []
        this.worker!.postMessage(request, transfer)
        if (this.flight?.request === request) this.flight.post = this.now() - sent
      } catch {
        this.recover()
      }
    }
  }
  private receive(reply: Answer, started?: number) {
    if (this.stopped || this.blocked || this.world !== reply.world) return
    this.sync()
    const flight = this.flight
    if (!flight || this.world !== reply.world || reply.seq < flight.request.seq) return
    const req = flight.request
    if (
      reply.kind === 'rejected' ||
      !complete(req, reply) ||
      reply.seq !== req.seq ||
      reply.target !== this.step ||
      reply.step !== this.step + (req.kind === 'advance' ? req.count : 0) ||
      reply.lastOrder !== (req.kind === 'edit' ? req.orders.at(-1)!.id : this.confirmedOrder) ||
      (req.kind === 'advance' && this.worker && !reply.delta)
    ) {
      this.recover()
      return
    }
    this.flight = undefined
    if (req.kind === 'advance' && this.queue.length && this.worker) {
      this.discard = req.seq
      if (!this.paused) this.owed += req.count
      this.flush()
      return
    }
    const now = this.now()
    if (req.kind === 'advance') {
      if (reply.delta) {
        try {
          applyDelta(this.game, reply.delta)
        } catch {
          this.protect()
          return
        }
        const { data } = reply.delta.packet
        if (data.byteLength * 4 >= data.buffer.byteLength || data.buffer.byteLength <= 65536)
          this.buffer = data.buffer
      }
      const cost = reply.compute / req.count
      this.perStep = this.perStep ? this.perStep * 0.75 + cost * 0.25 : cost
      this.step = reply.step
      this.confirmed = checkpoint(this.game, this.step, this.seq, this.confirmedOrder)
      this.options.stream.restore(reply.cursor)
    }
    if (req.kind === 'edit') {
      if (!this.accept(reply.receipts)) return
      this.confirmed = {
        ...this.confirmed,
        coins: req.orders.at(-1)!.after,
        seq: req.seq,
        lastOrder: this.confirmedOrder,
      }
    }
    const elapsed = this.now() - (started ?? now)
    const age = now - this.completedAt
    const transit = reply.delta
      ? Math.max(0, performance.timeOrigin + performance.now() - reply.delta.publishedAt)
      : 0
    if (req.kind !== 'edit') this.completedAt = this.now() - transit
    this.publish(reply)
    if (!this.queue.length) this.release()
    this.options.report?.({
      mode: this.mode,
      world: this.world,
      step: this.step,
      count: req.kind === 'advance' ? req.count : 0,
      command: this.confirmedOrder,
      compute: reply.compute,
      post: flight.post,
      encode: reply.encode,
      apply: elapsed,
      bytes: reply.delta?.packet.data.byteLength ?? 0,
      transferred: reply.delta?.packet.data.buffer.byteLength ?? 0,
      latency: now - flight.sent,
      queue: this.owed,
      age,
    })
    this.flush()
  }
  private accept(receipts: Receipt[]) {
    // Reject the entire acknowledgement if any item is malformed. A
    // partial log is not a recoverable transaction.
    for (let i = 0; i < receipts.length; i++) {
      const draft = this.queue[i],
        receipt = receipts[i]!
      if (
        !draft ||
        draft.id !== receipt.id ||
        receipt.step !== this.step ||
        !Object.is(draft.before - draft.after, receipt.cost)
      ) {
        this.protect()
        return false
      }
    }
    for (const receipt of receipts) {
      const draft = this.queue.shift()!
      this.confirmedOrder = receipt.id
      this.options.confirmed?.(receipt, this.now() - draft.since)
    }
    return true
  }
  private publish(reply?: Accepted) {
    this.emitting = true
    try {
      if (!this.queue.length && this.needSave) {
        this.options.save?.(this.replace)
        this.needSave = this.replace = false
      }
      if (reply) for (const { event } of reply.events) this.game.emit(event)
    } finally {
      this.emitting = false
    }
  }
  private terminate() {
    const worker = this.worker
    this.worker = undefined
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      worker.terminate()
    }
  }
  private recover() {
    if (!this.worker) {
      this.protect()
      return
    }
    this.terminate()
    const req = this.flight?.request
    if (req?.kind === 'advance' && !this.paused) this.owed += req.count
    this.flight = this.buffer = this.discard = undefined
    if (this.queue.length) {
      const receipts = certify(this.confirmed, {
        kind: 'edit',
        world: this.world,
        seq: this.seq,
        target: this.step,
        state: snapshot(this.game),
        orders: this.queue,
        cursor: this.options.stream.cursor(),
      })
      if (!receipts || !this.accept(receipts)) {
        this.protect()
        return
      }
    }
    this.local = new Kernel(true)
    this.world++
    this.seq = 0
    this.confirmed = checkpoint(this.game, this.step, 0, this.confirmedOrder)
    this.send({
      kind: 'open',
      world: this.world,
      seq: ++this.seq,
      target: this.step,
      lastOrder: this.confirmedOrder,
      state: snapshot(this.game),
      cursor: this.options.stream.cursor(),
    })
  }
  private protect() {
    this.terminate()
    this.blocked = true
    this.queue.length = 0
    this.owed = 0
    this.flight = undefined
    this.game.runtime.paused = true
    this.game.runtime.saveStatus = 'protected'
    this.release()
    this.options.failed?.()
  }
  stop() {
    this.stopped = true
    this.terminate()
    this.release()
  }
}
