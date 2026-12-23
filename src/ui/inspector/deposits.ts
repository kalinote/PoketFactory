import type { Amounts } from '@/core/types/material'
import { FLUIDS } from '@/data/fluids'
import { fusionRules, solidName } from '@/data/phase'
import { salts } from '@/simulation/fluid/solids'

export function describeDeposits(map: Amounts) {
  const hints = new Set<string>()
  const labels = Object.entries(map).map(([key, n]) => {
    const salt = salts.get(key)
    const amount = n * (salt?.kg ?? 1)
    const value = amount < 0.001 ? '<0.001' : +amount.toFixed(3)
    if (salt) hints.add('补' + FLUIDS[salt.solvent]!.name + '可复溶')
    else if (fusionRules.has(key)) hints.add('加热可熔化')
    return solidName(key) + ' ' + value + (salt ? ' kg' : 'L 等效液量')
  })
  return { text: labels.join(' + '), hint: [...hints].join(' · ') }
}
