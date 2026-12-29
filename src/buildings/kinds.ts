import { chambers, vesselSpec } from '@/data/vessels'
import { thermalCasings } from '@/data/components'
import type { Building, Pipe } from '@/core/types/building'
import { INTAKE_BASE_RPM } from '@/data/balance'
import type { BuildingId } from '@/data/buildings'
import { POWER_DEMAND } from '@/data/buildings'

export function isThermalChamber(type: string) {
  return Object.hasOwn(chambers, type)
}

export function isPowerFacility(type: string, legacy = false) {
  return (
    type === 'solar' ||
    type === 'turbine' ||
    type === 'hydro_turbine' ||
    type === 'cell' ||
    (type === 'regulator' && legacy) ||
    type === 'relay' ||
    type === 'terminal'
  )
}

export function isConsumerMachine(type: BuildingId) {
  return (POWER_DEMAND[type] || 0) > 0
}

export function isStopped(b: Building) {
  if ('control' in b && b.control) return !b.control.running
  return 'manualStop' in b && !!b.manualStop
}

export function getBuildingPowerDemand(b: Building) {
  if (!b) return 0
  if ((b.type === 'compressor' || b.type === 'pump') && isStopped(b)) return 0
  if ((b.type === 'compressor' || b.type === 'electrolyzer') && b.energy?.requestKW !== undefined)
    return b.energy.requestKW
  const base = POWER_DEMAND[b.type] || 0
  if (b.type === 'intake') {
    const sp =
      typeof b.targetRpm === 'number'
        ? b.targetRpm / INTAKE_BASE_RPM
        : typeof b.speedMult === 'number'
          ? b.speedMult
          : 1
    return Math.max(3, Math.round(base * Math.pow(Math.max(0.2, sp), 1.35)))
  }
  return base
}

export function isBeltType(type: string) {
  return type === 'belt' || type === 'insulated_belt'
}

export function isPipeType(type: string) {
  return type !== 'valve' && vesselSpec(type)?.geometry === 'line'
}

export function isThermalConduit(type: string) {
  return type === 'heat_pipe' || type === 'heat_exchanger'
}

export function isDragPipeTool(type: string): type is Pipe['type'] | 'heat_pipe' {
  return isPipeType(type) || type === 'heat_pipe'
}

export function isFluidContainer(type: string) {
  return !!vesselSpec(type)
}

export function canHeatConductTarget(type: string) {
  return (
    type === 'heat_pipe' ||
    type === 'heat_exchanger' ||
    isThermalChamber(type) ||
    type === 'chamber_ext' ||
    isFluidContainer(type) ||
    type === 'tank_ext' ||
    Object.hasOwn(thermalCasings, type) ||
    type === 'caster' ||
    type === 'bottler'
  )
}
