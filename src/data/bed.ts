import { ITEMS, isItemId } from './items'
import { resolveSubstanceId, SUBSTANCES } from './substances'

// A solid with a liquid transport form uses the existing equivalent L.
// Other pure charges use displaced L, never a second integer inventory.
export function charge(item: string) {
  const species = resolveSubstanceId(item)
  if (!isItemId(item) || !species) return
  const def = SUBSTANCES[species],
    form = ITEMS[item]
  const kg = form.massG / 1000,
    liters = kg / def.density.solid
  const units = def.liquid ? kg / def.density.liquid : liters
  if (
    ![units, liters, def.molarMass, def.cp.solid, def.solidProps.conductivity].every(
      (n) => Number.isFinite(n) && n > 0,
    )
  )
    throw Error('料床物性无效 ' + item)
  return {
    item,
    species,
    key: def.liquid?.key ?? 'bed_' + item,
    kg,
    liters,
    units,
    mol: form.massG / def.molarMass,
    area: 6 * Math.pow(liters / 1000, 2 / 3),
  }
}
export function dryCharge(key: string) {
  if (!key.startsWith('bed_')) return
  const c = charge(key.slice(4))
  if (c?.key !== key) return
  const def = SUBSTANCES[c.species]
  return {
    ...c,
    solidRatio: 1,
    conductivity: 60 * def.solidProps.conductivity,
    solidCp: (150 * def.density.solid * def.cp.solid) / def.molarMass,
  }
}
export function bedForms() {
  return Object.keys(ITEMS).flatMap((k) => charge(k) ?? [])
}
