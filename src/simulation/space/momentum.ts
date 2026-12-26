// Signed discharge per unit cell capacity, density weighted for the
// pressure solver. Positive faces point east/south. Column keys are
// negative so switching solver cannot reuse a different physical face.
export type Momentum = Map<number, number>

// Normalised discharge/s, not m/s. Calibrated at 1.5 m horizontal pitch:
// 54 cell volumes/s² per metre of head, with 4/s implicit damping. A
// full horizontal cell travels 1.5 m for every cell-volume displaced.
// Local inertial wave approximation in game cells and seconds. Pressure
// accelerates the stream, bed friction damps it even on a level reach.
// The implicit drag term keeps viscous liquids stable at low tick rates.
export function drive(previous: number, head: number, dt: number) {
  return (previous + 54 * dt * head) / (1 + 4 * dt)
}

// Four simultaneous neighbours must never empty the donor. Only liquid
// above the sill is available, independent of how far it will fall.
export function transfer(speed: number, wet: number, dt: number) {
  return Math.min(0.24 * Math.min(1, wet), Math.abs(speed) * dt)
}

// A plunging jet spreads at the landing surface. Only part of its
// kinetic head survives impact. Flux is measured in cell volumes/s.
// Never feed the dry drop height back into the upstream discharge.
export function landingHead(flux: number, drop: number) {
  return Math.min(0.2, 0.015 * flux * Math.sqrt(Math.max(0, drop)))
}
