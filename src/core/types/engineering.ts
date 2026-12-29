export const PROJECTS = ['intake', 'gravity', 'flood', 'boiler', 'wheel'] as const
export type Project = (typeof PROJECTS)[number]

/** Only player-selected cells and measurements. No recipes, commands,
 * injected inventories, callbacks, rewards or generator settings. */
export interface Study {
  kind: Project
  points: number[]
  low?: number
  high?: number
  seconds: number
  best: number
  done: boolean
  liters: number
  steam: number
  netKJ: number
  baseline: number
  sampled: number
  gap: number
  recovered: boolean
  dry: boolean
}

export interface FluidMeter {
  id: number
  liters: number
  kind: 'pipe' | 'source' | 'passive' | 'boost'
  from?: number
  kw?: number
  pipeVolume?: number
}
