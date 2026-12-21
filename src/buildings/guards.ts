import type {
  Belt,
  Building,
  Chamber,
  Conduit,
  Container,
  IntakeMachine,
  Pipe,
  Tank,
} from '@/core/types/building'
import { isBeltType, isFluidContainer, isPipeType, isThermalChamber, isThermalConduit } from './kinds'

type Tile = Building | null | undefined
export function isBelt(b: Tile): b is Belt {
  return !!b && isBeltType(b.type)
}
export function isPipe(b: Tile): b is Pipe {
  return !!b && isPipeType(b.type)
}
export function isChamber(b: Tile): b is Chamber {
  return !!b && isThermalChamber(b.type)
}
export function isConduit(b: Tile): b is Conduit {
  return !!b && isThermalConduit(b.type)
}
export function isContainer(b: Tile): b is Container {
  return !!b && isFluidContainer(b.type)
}
export function isTankBuilding(b: Tile): b is Tank {
  return b?.type === 'tank' || b?.type === 'hp_tank'
}
export function hasIntake(b: Tile): b is IntakeMachine {
  return (
    b?.type === 'turbine' ||
    b?.type === 'hydro_turbine' ||
    b?.type === 'compressor' ||
    b?.type === 'regulator' ||
    b?.type === 'gas_sep' ||
    b?.type === 'steam_trap'
  )
}
