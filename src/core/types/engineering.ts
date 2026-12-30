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
export const PROCESS_GOALS = ['filter', 'first', 'purify', 'convert', 'guard'] as const
export type ProcessGoal = (typeof PROCESS_GOALS)[number]
export type Sample = { supply: import('./material').Amounts; amount: number; score: number }
export interface Trial {
  kind: ProcessGoal
  outlet: number
  source: number
  tags: number[]
  target: string
  rule?: string
  second?: number
  start: number
  recorded?: boolean
  first?: Sample
  feed: import('./material').Amounts
  stock: number
  out: number
  product: number
  reflux: number
  created: number
  consumed: number
  cooling: number
  seconds: number
  stage: number
  peak: number
  low: number
  retained: number
  previous: number
  gap: number
  done: boolean
  invalid?: boolean
}
