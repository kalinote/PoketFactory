// Test-only observation of every spatial cell, including cells without a
// player's instrument. No part of this ledger feeds back into the model.
import type { Amounts } from '@/core/types/material'
import { identical } from './compare.ts'

type Reaction = {
  cell: number
  rule: string
  extent: number
  nu: Amounts
  heat: number
  reference: number
}
type Readout = { generated: Amounts; reactionHeat: number }
type Budget = { moles: Amounts; heat: number }
type Definitions = Record<string, { formula?: string }>

function add(out: Amounts, key: string, n: number) {
  out[key] = (out[key] ?? 0) + n
}

// Only unambiguous, complete formulae participate. Never silently treat
// an unknown composition, hydrate or generic mixture as zero atoms.
export function elements(amounts: Amounts, definitions: Definitions) {
  const result: Amounts = {}
  const unknown: string[] = []
  for (const [id, n] of Object.entries(amounts)) {
    const text = definitions[id]?.formula?.replace(/[₀-₉]/g, (s) => String(s.charCodeAt(0) - 0x2080))
    if (!text || !/^(?:[A-Z][a-z]?(?:[1-9][0-9]*)?)+$/.test(text)) {
      unknown.push(id)
      continue
    }
    for (const found of text.matchAll(/([A-Z][a-z]?)([0-9]*)/g))
      add(result, found[1]!, n * Number(found[2] || 1))
  }
  return { result, unknown }
}

export class ReactionLog {
  private a: Reaction[] = []
  private b: Reaction[] = []
  private definitions: Definitions = {}
  private generated: Amounts = {}
  private heat = 0
  private reference = 0
  readonly entries: (Reaction & { step: number })[] = []

  record(side: 'a' | 'b', value: Reaction, definitions: Definitions) {
    this[side].push(value)
    this.definitions = definitions
  }
  begin() {
    this.a.length = this.b.length = 0
  }
  end(step: number) {
    identical(this.a, this.b, step, 'all-cell reaction progress')
    for (const value of this.a) {
      this.entries.push({ step, ...value })
      this.heat += value.heat
      this.reference += value.reference
      for (const [id, n] of Object.entries(value.nu)) add(this.generated, id, n * value.extent)
    }
  }
  read(raw: Budget, start: Readout, local: Readout) {
    // Replace the change of the selected-cell meter, not the entire
    // reading (a saved run may start with a nonzero meter).
    const moles = { ...raw.moles }
    for (const [id, n] of Object.entries(local.generated)) add(moles, id, n)
    for (const [id, n] of Object.entries(start.generated)) add(moles, id, -n)
    for (const [id, n] of Object.entries(this.generated)) add(moles, id, -n)
    const heat = raw.heat + (local.reactionHeat - start.reactionHeat) - this.heat
    return {
      generated: { ...this.generated },
      heat: this.heat,
      reference: this.reference,
      chemistryElements: elements(this.generated, this.definitions),
      residual: {
        moles,
        heat,
        afterReference: heat - this.reference,
        elements: elements(moles, this.definitions),
      },
    }
  }
}
