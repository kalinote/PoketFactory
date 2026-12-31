import type { GameEvent, GameState } from '@/core/types/game'
import { reactionReadings } from '@/simulation/space/chemistry'
import { ground } from '@/world/space/geometry'
import type { Delta } from './projection'

export type Snapshot = Pick<GameState, 'world' | 'economy' | 'progress' | 'runtime'> & {
  readings?: ReturnType<typeof reactionReadings>
}
export function snapshot(game: GameState): Snapshot {
  const { world, economy, progress, runtime } = game
  return { world: ground(world), economy, progress, runtime, readings: reactionReadings(game) }
}
export type Verb = 'place' | 'demolish' | 'terrain' | 'configure' | 'contract' | 'clock' | 'undo'
export interface Order {
  action: Verb
  id: number
  target: number
  before: number
  after: number
}
export interface Receipt {
  id: number
  step: number
  cost: number
}
interface Header {
  world: number
  seq: number
  target: number
}
export type Open = Header & {
  kind: 'open'
  state: Snapshot
  cursor: number
  lastOrder: number
}
export type Edit = Header & {
  kind: 'edit'
  cursor: number
  orders: Order[]
} & (
    | {
        state: Snapshot
        after?: Steps
        // The response to a speculative advance was never committed in the
        // client. Replace only this unacknowledged branch at its exact base.
        discard?: number
      }
    | {
        // A pure pause or speed change at a committed boundary has no map
        // payload. A simultaneous edit or uncommitted advance needs a rebase.
        state?: never
        discard?: never
        clock: Pick<Snapshot['runtime'], 'speedMult' | 'paused'>
      }
  )
export interface Steps {
  level: number
  count: number
  speed: 1 | 2
  buffer?: ArrayBuffer
}
export type Advance = Header & Steps & { kind: 'advance' }
export type Request = Open | Edit | Advance
export function stepsOf(request?: Request) {
  if (request?.kind === 'advance') return request
  if (request?.kind === 'edit' && request.state) return request.after
  return undefined
}
// An edit can be final even while its following clock ticks are still
// speculative. A receipt never publishes those ticks or their events.
export type Commitment = Header & { kind: 'committed'; receipts: Receipt[] }
export type Answer =
  | Commitment
  | (Header & {
      kind: 'accepted'
      step: number
      cursor: number
      lastOrder: number
      receipts: Receipt[]
      events: { step: number; event: GameEvent }[]
      delta?: Delta
      compute: number
      encode: number
    })
  | (Header & {
      kind: 'rejected'
      reason: 'world' | 'sequence' | 'step' | 'order' | 'checkpoint' | 'exception'
    })
export type Accepted = Extract<Answer, { kind: 'accepted' }>
export interface Endpoint {
  postMessage(request: Request, transfer: Transferable[]): void
  terminate(): void
  onmessage: ((message: MessageEvent<Answer>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  onmessageerror: ((event: MessageEvent) => void) | null
}
