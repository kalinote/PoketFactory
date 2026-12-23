import type { Container } from '@/core/types/building'
import type { Amounts, FluidKind } from '@/core/types/material'
import { mixFluidMapInto, phaseCapacity } from '../fluid/mixing'
import { getGasTotal, getLiquidTotal } from '../fluid/properties'

interface Share {
  limit: number
  demand: number
}
interface Request {
  amount: number
  shares: Share[]
  deliver: (amount: number) => void
}

/** Each port reads the previous tick. Competing ports share the source
 * species and receiving headroom. A partially accepted parcel stays at
 * its source. Deferred pipe credits prevent a cascade through empty risers. */
export class PortBatch {
  private supplies = new Map<Container | number, Map<string, Share>>()
  private cells = new Map<number, Map<string, Share>>()
  private capacity = new Map<Container, Map<string, Share>>()
  private outgoing: Request[] = []
  private incoming: Request[] = []
  private pending = new Map<Container, Container>()
  private credits: (() => void)[] = []

  request(
    source: Container | number,
    kind: FluidKind,
    amount: number,
    available: number,
    fluids: Amounts,
    target: Container | null,
    deliver: (volume: number) => void,
    toSpace = false,
    layerId?: string,
    spaceRoom?: { id: number; liters: number },
  ) {
    const shares: Share[] = []
    const share = (group: Map<string, Share>, key: string, demand: number, limit: number) => {
      let item = group.get(key)
      if (!item) {
        item = { limit, demand: 0 }
        group.set(key, item)
      }
      // Several outlets may sample the same column at different heights.
      // The lowest exposed inlet sets the maximum accessible inventory.
      item.limit = Math.max(item.limit, limit)
      item.demand += demand
      shares.push(item)
    }
    let stock = this.supplies.get(source)
    if (!stock) this.supplies.set(source, (stock = new Map()))
    if (typeof source === 'number') share(stock, layerId ?? kind, amount, available)
    else {
      // A historic tank may select a different phase at each port.
      for (const [k, n] of Object.entries(fluids))
        if (n > 0) share(stock, k, (amount * n) / available, source.fluids[k] ?? 0)
    }
    if (spaceRoom) {
      let room = this.cells.get(spaceRoom.id)
      if (!room) this.cells.set(spaceRoom.id, (room = new Map()))
      share(room, kind, amount, spaceRoom.liters)
    }
    if (target) {
      let room = this.capacity.get(target)
      if (!room) this.capacity.set(target, (room = new Map()))
      const held = kind === 'gas' ? getGasTotal(target.fluids) : getLiquidTotal(target.fluids)
      share(room, kind, amount, Math.max(0, phaseCapacity(target, kind) - held))
    }
    const requests = toSpace ? this.incoming : this.outgoing
    requests.push({ amount, shares, deliver })
  }

  admit = (target: Container, fluids: Amounts, amount: number, temp: number) => {
    let draft = this.pending.get(target)
    if (!draft) {
      draft = { ...target, fluids: { ...target.fluids } }
      this.pending.set(target, draft)
    }
    const moved = mixFluidMapInto(draft, fluids, amount, temp)
    if (moved > 0)
      this.credits.push(() => {
        mixFluidMapInto(target, fluids, moved, temp)
      })
    return moved
  }

  commit() {
    for (const pass of [this.outgoing, this.incoming])
      for (const r of pass) {
        let scale = 1
        for (const share of r.shares)
          if (share.demand > share.limit) scale = Math.min(scale, share.limit / share.demand)
        r.deliver(r.amount * scale)
      }
    for (const credit of this.credits) credit()
  }
}
