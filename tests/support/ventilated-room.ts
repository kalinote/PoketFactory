import { atmospherePreset } from '../../src/data/atmosphere'

// A historic two-layer room, now available only as a regression fixture.
export function ventilatedRoom() {
  const map = atmospherePreset()
  map.layers = 2
  map.regions.push({ x: 12, y: 12, width: 24, height: 24, room: 1, opening: 0.45 })
  return map
}
