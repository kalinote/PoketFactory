import type { WorldState } from '@/core/types/game'
import type { Space } from '@/core/types/space'
import { adjacent, FACES, UP } from '@/world/space/geometry'
import { boundary } from '@/world/space/links'
import { surfaces } from '@/world/space/sections'

// Keep only the last input of a quiet hydraulic pass. Fluid and gas
// transfers replace stock objects. Temperatures and controls can also
// change in place. No sleep state is serialized or copied into an edit.
const rests = new WeakMap<Space, ReturnType<typeof watch>>()
function watch(w: WorldState, dt: number) {
  const s = w.space
  const ports = surfaces(s)
    .vents.concat(surfaces(s).drops)
    .map((p) => ({
      p,
      opening: p.opening,
      height: p.height,
      span: p.span,
      pore: p.pore,
      porosity: p.porosity,
      clog: p.clog,
    }))
  const cells = new Set<number>()
  function neighborhood(id: number) {
    if (id < 0) return
    cells.add(id)
    for (const d of FACES) {
      const other = adjacent(s, id, d)
      if (other >= 0) cells.add(other)
    }
  }
  for (const id of [...s.liquids.keys(), ...s.changed]) {
    // Surface pressure relaxation can reach the neighbours of the upper
    // gas cell as well, even if this liquid is completely full.
    neighborhood(id)
    neighborhood(adjacent(s, id, UP))
  }
  for (const p of surfaces(s).drops) neighborhood(adjacent(s, p.cell, p.dir))
  for (const id of s.deposits.keys()) neighborhood(id)
  const inputs = [...cells].map((id) => {
    const fluid = s.liquids.get(id),
      bed = s.deposits.get(id)
    const air = w.media.get(id) ?? boundary(w, id)
    return {
      id,
      air,
      amount: air.amountSL,
      temp: air.tempC,
      fluid,
      bed,
      temperatures: fluid?.layers.map((l) => l.temp),
      solidT: bed?.temp,
    }
  })
  return {
    dt,
    rev: s.revision,
    panels: s.panels,
    terrain: s.changed,
    volume: s.liters,
    inputs,
    ports,
    liquids: s.liquids.size,
    deposits: s.deposits.size,
  }
}

export function hydraulicsAtRest(w: WorldState, dt: number) {
  const s = w.space
  if (s.currents.size || s.phaseRates.size || !s.liquids.size) {
    rests.delete(s)
    return false
  }
  const prev = rests.get(s)
  if (
    prev &&
    prev.rev === s.revision &&
    prev.dt === dt &&
    prev.volume === s.liters &&
    prev.panels === s.panels &&
    prev.terrain === s.changed &&
    prev.liquids === s.liquids.size &&
    prev.deposits === s.deposits.size &&
    prev.ports.every(
      ({ p, height, span, opening, pore, porosity, clog }) =>
        p.pore === pore &&
        p.porosity === porosity &&
        p.clog === clog &&
        p.opening === opening &&
        p.height === height &&
        p.span === span,
    ) &&
    prev.inputs.every((i) => {
      const air = w.media.get(i.id) ?? boundary(w, i.id)
      return (
        air === i.air &&
        air.amountSL === i.amount &&
        air.tempC === i.temp &&
        s.liquids.get(i.id) === i.fluid &&
        s.deposits.get(i.id) === i.bed &&
        i.bed?.temp === i.solidT &&
        !i.fluid?.layers.some((l, j) => l.temp !== i.temperatures![j])
      )
    })
  )
    return true
  rests.set(s, watch(w, dt))
  return false
}
