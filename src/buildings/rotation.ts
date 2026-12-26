import type { Building } from '@/core/types/building'
import { rotate } from '@/core/directions'
import {
  getChamberFuelInMask,
  getChamberGasOutMask,
  getChamberSolidOutMask,
  syncLegacyChamberDirs,
} from './chambers'
import { isChamber } from './guards'
import { isPipeType, isThermalConduit } from './kinds'
import { vesselSpec } from '@/data/vessels'
import { rotateMaskCW, rotatePortFiltersCW } from './masks'
import { getGasSepOutMask } from './ports'

export function canRotate(b: Pick<Building, 'type'>) {
  return (
    !isPipeType(b.type) &&
    !isThermalConduit(b.type) &&
    vesselSpec(b.type)?.geometry !== 'reservoir' &&
    b.type !== 'tank_ext' &&
    b.type !== 'chamber_ext' &&
    b.type !== 'bridge' &&
    b.type !== 'vent' &&
    b.type !== 'solar' &&
    b.type !== 'placeholder' &&
    b.type !== 'relay' &&
    b.type !== 'terminal'
  )
}

/** 旋转建筑时，端口方向、关闭掩码和白名单必须跟着同一面移动。 */
export function rotateBuilding(b: Building) {
  if (!canRotate(b)) return
  if (b.closedMask) b.closedMask = rotateMaskCW(b.closedMask)
  if (b.portFilters) b.portFilters = rotatePortFiltersCW(b.portFilters)
  if (b.minPurity)
    b.minPurity = Object.fromEntries(Object.entries(b.minPurity).map(([d, p]) => [rotate(Number(d)), p]))
  if (b.type === 'storage') {
    b.outMask = rotateMaskCW(b.outMask)
  } else if (isChamber(b)) {
    b.solidOutMask = rotateMaskCW(getChamberSolidOutMask(b))
    b.gasOutMask = rotateMaskCW(getChamberGasOutMask(b))
    b.fuelInMask = rotateMaskCW(getChamberFuelInMask(b))
    syncLegacyChamberDirs(b)
  } else if (b.type === 'gas_sep') {
    b.outMask = rotateMaskCW(getGasSepOutMask(b))
    if (b.pureOutDir >= 0) b.pureOutDir = rotate(b.pureOutDir)
    if (b.wasteOutDir >= 0) b.wasteOutDir = rotate(b.wasteOutDir)
  } else if (b.type === 'electrolyzer') {
    if (b.h2OutDir >= 0) b.h2OutDir = rotate(b.h2OutDir)
    if (b.o2OutDir >= 0) b.o2OutDir = rotate(b.o2OutDir)
  }
  b.dir = rotate(b.dir)
}
