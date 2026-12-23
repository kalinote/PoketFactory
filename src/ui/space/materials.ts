import { FLUIDS, GAS_KEYS, LIQUID_KEYS } from '@/data/fluids'
import { fusionRules, solidName, solidColor } from '@/data/phase'
import { salts } from '@/simulation/fluid/solids'
import { workshop } from './state'

export const feeds = [
  ...[...LIQUID_KEYS, ...GAS_KEYS].map((key) => {
    const f = FLUIDS[key]!
    return {
      key,
      id: key,
      kind: f.kind,
      name: f.name,
      unit: f.kind === 'gas' ? 'SL' : 'L',
      temp: f.defaultTemp,
      color: f.color,
    }
  }),
  ...[...fusionRules.keys(), ...salts.keys()].map((key) => ({
    key,
    id: 'solid:' + key,
    kind: 'solid' as const,
    name: solidName(key),
    unit: 'L',
    temp: Math.max(-273, Math.min(25, (fusionRules.get(key)?.meltC ?? 30) - 5)),
    color: solidColor(key),
  })),
]
export function feed() {
  return feeds.find((f) => f.id === workshop.feed)!
}
export function describeFeed(n: number) {
  const f = feed()
  return f.name + ' ' + Number(n.toPrecision(5)) + ' ' + f.unit + ' · ' + workshop.temperature + ' °C'
}
