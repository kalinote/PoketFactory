import { INTAKE_BASE_RPM } from '@/data/balance'
import { POWER_DEMAND } from '@/data/buildings'

export function isThermalChamber(type) {
  return type === 'smelter' || type === 'furnace'
}

export function isPowerFacility(type) {
  return (
    type === 'solar' ||
    type === 'coal_gen' ||
    type === 'turbine' ||
    type === 'hydro_turbine' ||
    type === 'cell' ||
    type === 'regulator' ||
    type === 'relay' ||
    type === 'terminal'
  )
}

export function isConsumerMachine(type) {
  return (POWER_DEMAND[type] || 0) > 0
}

export function getBuildingPowerDemand(b) {
  if (!b) return 0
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

export function isBeltType(type) {
  return type === 'belt' || type === 'insulated_belt'
}

export function isPipeType(type) {
  return type === 'pipe' || type === 'insulated_pipe' || type === 'hp_pipe'
}

function isHeatPipe(type) {
  return type === 'heat_pipe'
}

export function isThermalConduit(type) {
  return type === 'heat_pipe' || type === 'heat_exchanger'
}

export function isDragPipeTool(type) {
  return isPipeType(type) || type === 'heat_pipe'
}

export function isFluidContainer(type) {
  return isPipeType(type) || type === 'valve' || type === 'tank' || type === 'hp_tank'
}

export function canHeatConductTarget(type) {
  return (
    type === 'heat_pipe' ||
    type === 'heat_exchanger' ||
    isThermalChamber(type) ||
    type === 'chamber_ext' ||
    isFluidContainer(type) ||
    type === 'tank_ext' ||
    type === 'cell' ||
    type === 'caster' ||
    type === 'bottler'
  )
}
