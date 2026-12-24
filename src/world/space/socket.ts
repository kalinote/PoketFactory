import type { Building } from '@/core/types/building'
import { canHeatConductTarget, isBeltType, isDragPipeTool, isPipeType } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { hasIntake } from '@/buildings/guards'
import { intakes, vesselSpec } from '@/data/vessels'

export function lineFamily(t: string) {
  if (isBeltType(t)) return 'belt'
  if (t === 'heat_pipe') return 'thermal'
  if (isPipeType(t) || t === 'valve') return vesselSpec(t)!.tier
  if (t === 'steam_trap' || t === 'vent') return 'low'
  return null
}
// Closing the valve inside a machine does not detach its mounting flange.
export function connector(b: Building, tool: string, side: number, mount = false) {
  const family = lineFamily(tool)
  if (!mount && isPortClosed(b, side) && !isDragPipeTool(b.type)) return false
  if (family === 'belt')
    return (
      isBeltType(b.type) ||
      [
        'splitter',
        'merger',
        'storage',
        'miner',
        'assembler',
        'furnace',
        'smelter',
        'caster',
        'packer',
        'bottler',
        'bridge',
      ].includes(b.type)
    )
  if (family === 'thermal') return canHeatConductTarget(b.type)
  if (b.type === 'pump' || b.type === 'intake') return family === 'low' && b.dir === side
  if (b.type === 'vent') return family === 'low'
  if (b.type === 'steam_trap') return family === 'low' && b.dir !== side
  if (b.type === 'valve' && b.dir % 2 !== side % 2) return false
  if (hasIntake(b)) {
    const rule = intakes[b.type]
    const required = 'expander' in b && b.expander ? 'high' : rule.tier
    if (rule.inlet === 'rear' && side !== (b.dir + 2) % 4) {
      if (b.type === 'membrane' && side === (b.dir + 1) % 4) return true
      return side === b.dir && family === (b.type === 'compressor' ? 'high' : 'low')
    }
    return required === 'both' || required === family
  }
  const tier = vesselSpec(b.type)?.tier
  return tier
    ? family === tier
    : [
        'tank_ext',
        'furnace',
        'smelter',
        'chamber_ext',
        'bottler',
        'caster',
        'electrolyzer',
        'bridge',
      ].includes(b.type)
}
