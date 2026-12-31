import { FIXED_SIM_DT } from '@/app/clock'
import { randomStream } from '@/core/random'
import type { GameState } from '@/core/types/game'
import { displayReadings } from '@/simulation/space/chemistry'
import { stepSimulation } from '@/simulation/step'
import { atLevel } from '@/world/space/levels'
import { Projector } from './projection'
import {
  stepsOf,
  type Request,
  type Answer,
  type Accepted,
  type Commitment,
  type Edit,
  type Receipt,
} from './protocol'

interface Checkpoint {
  seq: number
  step: number
  coins: number
  lastOrder: number
  time: number
  elapsed: number
}
export function checkpoint(g: GameState, step: number, seq: number, lastOrder: number): Checkpoint {
  return {
    seq,
    step,
    lastOrder,
    coins: g.economy.coins,
    time: g.runtime.beltAnimTime,
    elapsed: g.world.space.elapsed,
  }
}
// Construction and inspector code produce atomic drafts at the most
// recently displayed boundary. Do not admit a draft at a different step,
// against a different balance, or with a gap/duplicate in the input log.
export function certify(anchor: Checkpoint, req: Edit) {
  const g = req.state
  if (!req.orders.length || !Number.isFinite(req.cursor)) return
  if (g) {
    if (g.world.level || g.runtime.beltAnimTime !== anchor.time || g.world.space.elapsed !== anchor.elapsed)
      return
  } else if (
    !req.clock ||
    typeof req.clock.paused !== 'boolean' ||
    (req.clock.speedMult !== 1 && req.clock.speedMult !== 2)
  )
    return
  const receipts: Receipt[] = []
  let order = anchor.lastOrder
  let balance = anchor.coins
  for (const item of req.orders) {
    if (
      item.id !== ++order ||
      item.target !== anchor.step ||
      item.before !== balance ||
      !Number.isFinite(item.after)
    )
      return
    if (!g && (item.action !== 'clock' || item.after !== balance)) return
    receipts.push({ id: item.id, step: anchor.step, cost: balance - item.after })
    balance = item.after
  }
  if (g && balance !== g.economy.coins) return
  return receipts
}

// There is only one writer. A local kernel may share the committed
// objects with the UI. A worker owns detached state and sends deltas.
export class Kernel {
  private world = -1
  private last?: Checkpoint
  private pending?: Checkpoint
  private earlier?: Checkpoint
  private model?: GameState
  private projector?: Projector
  private random = randomStream(0)
  private local: boolean
  constructor(local = false) {
    this.local = local
  }

  execute(req: Request, commit?: (reply: Commitment) => void): Exclude<Answer, Commitment> {
    const { seq, world, target } = req
    const header = { seq, world, target }
    if (req.kind === 'open') {
      if (world <= this.world) return { ...header, kind: 'rejected', reason: 'world' }
      if (!Number.isSafeInteger(target) || target < 0 || !Number.isFinite(req.cursor))
        return { ...header, kind: 'rejected', reason: 'checkpoint' }
    } else {
      if (world !== this.world || !this.last) return { ...header, kind: 'rejected', reason: 'world' }
      if (seq !== this.last.seq + 1) return { ...header, kind: 'rejected', reason: 'sequence' }
    }
    const result: Accepted = {
      ...header,
      kind: 'accepted',
      step: target,
      cursor: 0,
      lastOrder: 0,
      receipts: [],
      events: [],
      compute: 0,
      encode: 0,
    }
    if (req.kind === 'open' || req.kind === 'edit') {
      let order: number
      if (req.kind === 'edit') {
        // Only unacknowledged advances can be superseded, never edits.
        // A clock-only message cannot restore a superseded branch.
        let base = this.last
        if (req.discard !== undefined) {
          if (!req.state) return { ...header, kind: 'rejected', reason: 'checkpoint' }
          base =
            req.discard === this.last?.seq
              ? this.pending
              : req.discard === this.pending?.seq
                ? this.earlier
                : undefined
        }
        if (!base || base.step !== target) return { ...header, kind: 'rejected', reason: 'step' }
        const checked = certify(base, req)
        if (!checked) return { ...header, kind: 'rejected', reason: 'order' }
        result.receipts = checked
        order = checked.at(-1)!.id
      } else order = req.lastOrder
      this.world = world
      if (req.state) {
        this.random.restore(req.cursor)
        const { readings, ...stock } = req.state
        this.model = { ...stock, random: this.random.draw, storage: null, emit: () => {} }
        displayReadings(this.model, readings)
        this.projector = undefined
      } else {
        if (!this.model || req.cursor !== this.random.cursor())
          return { ...header, kind: 'rejected', reason: 'checkpoint' }
        this.model.runtime.paused = req.clock.paused
        this.model.runtime.speedMult = req.clock.speedMult
      }
      this.last = checkpoint(this.model, target, seq, order)
      this.earlier = this.pending = undefined
    }
    const batch = stepsOf(req)
    if (batch) {
      const model = this.model!,
        last = this.last!
      if (
        (req.kind === 'edit' && model.runtime.paused) ||
        target !== last.step ||
        !Number.isSafeInteger(batch.count) ||
        batch.count <= 0 ||
        batch.count > 12
      )
        return { ...header, kind: 'rejected', reason: 'step' }
      const view = atLevel(model, batch.level)
      // Confirm the transaction before the first cold simulation step.
      // No edits follow this point until the entire message is processed.
      if (req.kind === 'edit') commit?.({ ...header, kind: 'committed', receipts: result.receipts })
      if (!this.local) this.projector ??= new Projector(model)
      model.runtime.speedMult = batch.speed
      model.runtime.paused = false
      view.emit = (event) => result.events.push({ step: result.step, event })
      const started = performance.now()
      for (let i = 0; i < batch.count; i++) {
        result.step++
        stepSimulation(view, FIXED_SIM_DT)
      }
      view.emit = () => {}
      result.compute = performance.now() - started
      this.earlier = this.pending
      this.pending = last
      this.last = checkpoint(model, result.step, seq, last.lastOrder)
      if (this.projector) {
        const encode = performance.now()
        result.delta = this.projector.publish(model, batch.buffer)
        result.encode = performance.now() - encode
      }
    }
    result.lastOrder = this.last!.lastOrder
    result.cursor = this.random.cursor()
    return result
  }
}
