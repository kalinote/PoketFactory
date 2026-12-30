import { distill } from './trialEvents'
import { paths } from './chemistry'
import type { GameState } from '@/core/types/game'
import type { Space, Panel, ProcessWindow } from '@/core/types/space'
import type { Amounts } from '@/core/types/material'
import { DOWN, adjacent, faceKey, FACES, panelAt, solid, liquidAt } from '@/world/space/geometry'
import { inserts } from '@/data/interfaces'
import { landing } from '@/world/space/drop'
import { addMoles, spatialBalance } from '../fluid/balance'

export function branches(s: Space, id: number) {
  return FACES.flatMap((dir) => {
    const p = panelAt(s, id, dir)
    return p && (p.fitting === 'valve' || (p.cell === id && ['tap', 'outlet', 'spill'].includes(p.fitting)))
      ? [{ key: faceKey(s, id, dir), dir, p }]
      : []
  })
}
export function inventory(s: Space, ids: number[]) {
  return ids.reduce((sum, id) => sum + liquidAt(s, id), 0)
}
// Trace the material side, never through conductive walls, pipes or the
// selected outlet. Closed internal gates remain inside the same window.
export function trace(g: GameState, splitter: number, product: number, reflux?: number) {
  const w = g.world,
    s = w.space
  const exits = branches(s, splitter)
  const outlet = exits.find((a) => a.key === product)
  const back = exits.find((a) => a.key === reflux)
  if (!outlet || product === reflux || (reflux !== undefined && !back)) return
  const cells = new Set([splitter])
  for (const id of cells) {
    if (cells.size > 128) return
    for (const d of FACES) {
      const key = faceKey(s, id, d),
        p = s.panels.get(key)
      if (key === product || (p && p.fitting !== 'valve' && !inserts[p.fitting])) continue
      const next = adjacent(s, id, d)
      if (next < 0) return
      if (!solid(w, next)) cells.add(next)
    }
  }
  const tip = (a: (typeof exits)[number]) =>
    a.p.fitting === 'spill' ? landing(w, a.p) : adjacent(s, splitter, a.dir)
  if (
    cells.has(tip(outlet)) ||
    (back && back.p.fitting !== 'tap' && back.p.fitting !== 'outlet' && !cells.has(tip(back)))
  )
    return
  return [...cells].sort((a, b) => a - b)
}
export function startProcess(
  g: GameState,
  splitter: number,
  product: number,
  reflux?: number,
  goal?: number,
  returnInlet?: number,
) {
  const s = g.world.space,
    cells = trace(g, splitter, product, reflux)
  if (!cells || (goal !== undefined && !(Number.isFinite(goal) && goal > 0))) return
  // External return lines are paired explicitly. Material in flight
  // stays in the loop until accepted at the second boundary.
  const returnPort = reflux === undefined ? undefined : s.panels.get(reflux)
  const piped = returnPort?.fitting === 'tap' || returnPort?.fitting === 'outlet'
  if (piped) {
    if (returnInlet === undefined || returnInlet === reflux || returnInlet === product) return
    const inlet = s.panels.get(returnInlet)
    if (!inlet || !cells.includes(inlet.cell) || !['tap', 'inlet'].includes(inlet.fitting)) return
  }
  const run: ProcessWindow = {
    ...(piped ? { returnInlet, inTransit: {} } : {}),
    splitter,
    cells,
    product,
    reflux,
    goal,
    started: s.elapsed,
    initial: spatialBalance(g, cells).moles,
    initialL: inventory(s, cells),
    feed: {},
    collected: {},
    returned: {},
    bottoms: {},
    exhaust: {},
    heating: 0,
    cooling: 0,
  }
  s.process = run
  return run
}

// Called on accepted parcels, never on the last visible rate. A wet
// aperture can exchange gas and liquid on different simulation clocks.
export function crossing(s: Space, p: Panel, stock: Amounts, amount: number, gas = false) {
  const m = s.process
  if (!amount) return
  const key = faceKey(s, p.cell, p.dir)
  if (s.projects?.length) recordTrial(s, key, stock, amount, gas)
  if (!m) return
  if (m.inTransit && key === m.returnInlet && !gas) {
    const net = addMoles({}, stock, -amount)
    for (const [k, n] of Object.entries(net)) {
      const outstanding = m.inTransit[k] ?? 0
      const fromLoop = Math.min(outstanding, n)
      m.inTransit[k] = outstanding - fromLoop
      for (const t of s.projects ?? [])
        if (
          t.kind === 'purify' &&
          !t.done &&
          !t.invalid &&
          !t.recorded &&
          t.start === m.started &&
          t.second === m.reflux
        )
          t.reflux += fromLoop
      if (n > fromLoop) m.feed[k] = (m.feed[k] ?? 0) + n - fromLoop
    }
    return
  }
  if (key === m.product || key === m.reflux) {
    const net = p.cell === m.splitter ? amount : -amount
    const product = key === m.product
    // The dry part of a liquid outlet can simultaneously breathe.
    if (gas) {
      if (product) addMoles(m.exhaust, stock, net)
      return
    }
    addMoles(product ? m.collected : m.returned, stock, net)
    if (!product && m.inTransit) addMoles(m.inTransit, stock, net)
    if (product && net > 0) {
      m.first ??= s.elapsed - m.started
      if (m.goal && m.reached === undefined && sum(m.collected) >= m.goal) m.reached = s.elapsed - m.started
    }
    return
  }
  const inside = m.cells.includes(p.cell)
  if (p.fitting === 'spill') {
    if (m.cells.includes(adjacent(s, p.dir === DOWN ? p.cell : adjacent(s, p.cell, p.dir), DOWN)) === inside)
      return
  } else if (!inside || p.fitting === 'valve' || inserts[p.fitting] || p.fitting === 'pipe') return
  const signed = inside ? amount : -amount
  if (signed < 0) addMoles(m.feed, stock, -signed)
  else addMoles(gas ? m.exhaust : m.bottoms, stock, signed)
}
export function recordHeat(s: Space, p: Panel, id: number, q: number) {
  const m = s.process
  if (!m || !m.cells.includes(id) || m.cells.includes(id === p.cell ? adjacent(s, p.cell, p.dir) : p.cell))
    return
  if (q > 0) m.heating += q
  else m.cooling -= q
}
export function sum(a: Amounts) {
  return Object.values(a).reduce((t, n) => t + n, 0)
}
export function results(m: ProcessWindow, target: string) {
  const out = sum(m.collected),
    back = sum(m.returned)
  const available = (m.initial[target] ?? 0) + (m.feed[target] ?? 0),
    sold = m.collected[target] ?? 0
  return {
    out,
    back,
    purity: out > 0 ? sold / out : null,
    recovery: available > 0 && out > 0 ? sold / available : null,
    ratio: out > 0 ? back / out : null,
    unitHeat: out > 0 ? m.heating / out : null,
  }
}

// Signed accepted boundary transfers only. An output must have a local
// production witness as well. Neither old inventory nor recirculation
// creates condensation or a positive net reaction extent.
export function recordTrial(s: Space, key: number, stock: Amounts, amount: number, gas: boolean) {
  for (const p of s.projects ?? []) {
    if (p.done || p.invalid || p.recorded) continue
    if (distill(p)) {
      if (gas) continue
      if (key === p.second && !s.process?.inTransit) {
        const panel = s.panels.get(key)!
        const net = panel.cell === s.process?.splitter ? amount : -amount
        p.reflux += sum(addMoles({}, stock, net))
        continue
      }
    }
    if (key !== p.outlet) continue
    if (p.kind === 'filter' && gas) continue
    const signed = distill(p) && s.panels.get(key)?.cell !== s.process?.splitter ? -amount : amount
    const mol = addMoles({}, stock, signed)
    p.out += sum(mol)
    if (p.kind === 'convert') {
      const path = paths.find((x) => x.rule.id === p.rule)
      if (path) for (const [k, n] of Object.entries(mol)) if ((path.nu[k] ?? 0) > 0) p.product += n
    } else p.product += mol[p.target] ?? 0
  }
}
