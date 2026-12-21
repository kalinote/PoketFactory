import type { Item } from '@/core/types/material'
import { AMBIENT_TEMP } from '@/data/balance'
import { ITEMS, type ItemId } from '@/data/items'
import { getMatterState } from '@/simulation/chemistry/phase'

export function storageItemKey(entry: Item | ItemId) {
  return typeof entry === 'string' ? entry : entry.type
}

export function storageItemTemp(entry: Item | ItemId) {
  return typeof entry === 'object' && entry && typeof entry.temp === 'number' ? entry.temp : AMBIENT_TEMP
}

export function itemLabel(itemKey: string) {
  const def = ITEMS[itemKey]
  if (!def) return itemKey
  return def.formula ? `${def.name}(${def.formula})` : def.name
}

export function getItemVolumeCm3(itemKey: string) {
  const def = ITEMS[itemKey]
  if (!def || !def.density) return 0
  return def.massG / def.density
}

export function formatVolume(cm3: number) {
  const v = Math.max(0, Number(cm3) || 0)
  if (v >= 1000000) {
    const m3 = v / 1000000
    return (
      (m3 >= 100 ? m3.toFixed(0) : m3 >= 10 ? m3.toFixed(1) : m3.toFixed(2))
        .replace(/\.0+$/, '')
        .replace(/(\.\d*[1-9])0+$/, '$1') + 'm³'
    )
  }
  if (v >= 1000) {
    const l = v / 1000
    return (
      (l >= 100 ? l.toFixed(0) : l >= 10 ? l.toFixed(1) : l.toFixed(2))
        .replace(/\.0+$/, '')
        .replace(/(\.\d*[1-9])0+$/, '$1') + 'L'
    )
  }
  return (v >= 100 ? v.toFixed(0) : v.toFixed(1)).replace(/\.0$/, '') + 'cm³'
}

export function getBeltItemMetrics(itemObj: Item | null) {
  if (!itemObj) return null
  const def = ITEMS[itemObj.type]
  if (!def) return null
  const amount = typeof itemObj.amount === 'number' && itemObj.amount > 0 ? itemObj.amount : 1
  const massG = typeof itemObj.massG === 'number' && itemObj.massG > 0 ? itemObj.massG : def.massG * amount
  const volCm3 = def.density ? massG / def.density : 0
  const temp = typeof itemObj.temp === 'number' ? itemObj.temp : AMBIENT_TEMP
  const state = getMatterState(itemObj.type, temp)
  return { def, amount, massG, volCm3, density: def.density, temp, state }
}

export function formatMass(grams: number) {
  const g = Math.max(0, Number(grams) || 0)
  if (g >= 1000000) {
    const t = g / 1000000
    return (
      (t >= 100 ? t.toFixed(0) : t >= 10 ? t.toFixed(1) : t.toFixed(2))
        .replace(/\.0+$/, '')
        .replace(/(\.\d*[1-9])0+$/, '$1') + 't'
    )
  }
  if (g >= 1000) {
    const kg = g / 1000
    return (kg >= 100 ? kg.toFixed(0) : kg.toFixed(1)).replace(/\.0$/, '') + 'kg'
  }
  return Math.round(g) + 'g'
}
