import type { GameState } from '@/core/types/game'

// Compare in iteration order, including map order, -0, tiny amounts and undefined.
// JSON and the save codecs deliberately omit part of this information.
export function identical(a: unknown, b: unknown, step: number, phase: string) {
  const path: (number | string)[] = []
  const ancestors = new Set<object>()
  function fail(left: unknown, right: unknown): never {
    const show = (v: unknown) =>
      typeof v === 'object' ? Object.prototype.toString.call(v) : Object.is(v, -0) ? '-0' : String(v)
    throw Error(`step ${step} / ${phase} / ${path.join('.')} : ${show(left)} != ${show(right)}`)
  }
  function visit(a: unknown, b: unknown) {
    // A stationary reactor records infinite residence by definition (chemistry/kinetics).
    if (
      typeof a === 'number' &&
      !Number.isFinite(a) &&
      !(a === Infinity && path.at(-1) === 'residence' && path.at(-2) === 'kinetics')
    )
      fail(a, b)
    if (Object.is(a, b)) return
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || a.constructor !== b.constructor)
      fail(a, b)
    if (ancestors.has(a)) return
    if (a instanceof Map && b instanceof Map) {
      const right = b.entries()
      for (const [key, value] of a) {
        path.push('[' + key + ']')
        const other = right.next()
        if (other.done || other.value[0] !== key) fail(key, other.value?.[0])
        visit(value, other.value[1])
        path.pop()
      }
      if (a.size !== b.size) fail(a.size, b.size)
      return
    }
    if (a instanceof Set && b instanceof Set) {
      visit([...a], [...b])
      return
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) fail(a.length, b.length)
      for (let i = 0; i < a.length; i++) {
        // Large planar grids are dense arrays of numbers or empty cells.
        // Keep the full comparison (including the presence bit) for holes,
        // non-finite values and any actual difference.
        const x = a[i]
        if ((x === null || (typeof x === 'number' && Number.isFinite(x))) && Object.is(x, b[i])) continue
        path.push(i)
        if (i in a !== i in b) fail('hole', 'element')
        visit(a[i], b[i])
        path.pop()
      }
      return
    }
    const left = a as Record<string, unknown>,
      right = b as Record<string, unknown>
    const keys = Object.keys(left),
      others = Object.keys(right)
    if (keys.length !== others.length) fail(keys, others)
    // Every planar world refers back to the same surface and space.
    const cycle = 'levels' in a || 'envTempGrid' in a
    if (cycle) ancestors.add(a)
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]!
      path.push(k)
      if (k !== others[i]) fail(k, others[i])
      visit(left[k], right[k])
      path.pop()
    }
    if (cycle) ancestors.delete(a)
  }
  visit(a, b)
}

export function state({ world, economy, progress, runtime }: GameState) {
  return { world, economy, progress, runtime }
}
export function receipts(g: GameState) {
  const w = g.world,
    s = w.space
  return {
    clock: s.elapsed,
    mix: w.mixingTime,
    flows: w.boundaryFlow,
    ledger: s.ledger,
    materials: s.materials,
    imported: w.atmosphere.imported,
    exported: w.atmosphere.exported,
    boundaries: s.hydrology?.boundaries,
    chemistry: s.chemistry,
    process: s.process,
    nodes: s.nodes,
    projects: s.projects,
    economy: g.economy,
    progress: g.progress,
  }
}
