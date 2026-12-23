import type { AirMap, AirSpace, Atmosphere } from '@/core/types/air'
import type { BuildingId } from './buildings'
import { COLS, ROWS } from './balance'

export const AREA = COLS * ROWS
export const WATER_LAYER = AREA
export const UPPER_AIR = 2 * AREA
export const MIX_STEP = 0.2
export const REFERENCE_OXYGEN = 0.21

// The historic atmosphere is also the default for standalone simulation probes.
export function originalAtmosphere(): AirMap {
  return {
    version: 1,
    layers: 1,
    regions: [],
    base: {
      fractions: { o2: REFERENCE_OXYGEN, n2: 1 - REFERENCE_OXYGEN },
      amountSL: 3600,
      volumeL: 3600,
      tempC: 25,
      opening: 1,
      permeability: 1,
      room: 0,
    },
  }
}

export type AirPreset = 'plain' | 'valley' | 'workshop'
export function atmospherePreset(preset: AirPreset = 'plain'): AirMap {
  const map = originalAtmosphere()
  map.version = 2
  map.base.fractions = { n2: 0.78, o2: 0.2, ar: 0.01, co2: 0.01 }
  if (preset === 'valley') {
    map.wind = { dir: 1, speed: 0.65 }
    map.regions.push({
      x: 0,
      y: 0,
      width: 8,
      height: ROWS,
      fractions: { n2: 0.7, o2: 0.18, ar: 0.01, co2: 0.11 },
      tempC: 32,
    })
  }
  if (preset === 'workshop') {
    map.layers = 2
    // The roof damper of this pre-existing room can be shut without editing terrain.
    map.regions.push({ x: 12, y: 12, width: 24, height: 24, room: 1, opening: 0.45 })
  }
  return map
}

// Lower-layer obstructions reduce effective cross-section, never erase the gas.
export const airPassage: Partial<Record<BuildingId, number>> = {
  furnace: 0.78,
  smelter: 0.78,
  storage: 0.62,
  tank: 0.58,
  hp_tank: 0.58,
  tank_ext: 0.58,
  chamber_ext: 0.78,
  assembler: 0.7,
  solar: 0.9,
}

export function createAtmosphere(map: AirMap = originalAtmosphere()): Atmosphere {
  const spaces = new Map<number, AirSpace>()
  const interfaces = new Set<number>()
  // Later regions override only the specified fields, down to a single column.
  for (const { x, y, width, height, ...fields } of map.regions) {
    for (let j = y; j < y + height; j++)
      for (let i = x; i < x + width; i++) {
        const id = j * COLS + i
        spaces.set(id, { ...(spaces.get(id) ?? map.base), ...fields })
      }
  }
  function interfaceAt(id: number, other: number) {
    const a = spaces.get(id) ?? map.base,
      b = spaces.get(other) ?? map.base
    if (
      a.room === b.room &&
      (a.fractions !== b.fractions ||
        a.tempC !== b.tempC ||
        a.amountSL / a.volumeL !== b.amountSL / b.volumeL)
    ) {
      interfaces.add(id)
      interfaces.add(other)
    }
  }
  for (const id of spaces.keys()) {
    if (id % COLS) interfaceAt(id, id - 1)
    if (id % COLS < COLS - 1) interfaceAt(id, id + 1)
    if (id >= COLS) interfaceAt(id, id - COLS)
    if (id < AREA - COLS) interfaceAt(id, id + COLS)
  }
  return {
    map,
    spaces,
    interfaces,
    jets: new Map(),
    flows: new Map(),
    events: new Map(),
    clock: 0,
    imported: {},
    exported: {},
  }
}
