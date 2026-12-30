import type { SignalControl } from './building'

export const operations = ['test', 'and', 'or', 'not', 'delay', 'hold', 'valid', 'greater'] as const
export type LogicNode = {
  id: number
  op: (typeof operations)[number]
  inputs: number[]
  sensor?: SignalControl
  seconds?: number
  elapsed?: number
  value?: boolean | null
}
