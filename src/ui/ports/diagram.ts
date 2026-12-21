import { isChamber, isPipe, isTankBuilding } from '@/buildings/guards'
import type { Building } from '@/core/types/building'
import { renderChamberExtPortBar, renderSmelterPortBar } from '@/ui/ports/chamber'
import { renderElectrolyzerPortBar } from '@/ui/ports/electrolyzer'
import { renderHeatExchangerPortBar, renderHeatPipePortBar, renderPipePortBar } from '@/ui/ports/pipe'
import { renderGasSepPortBar } from '@/ui/ports/separator'
import { renderStoragePortBar } from '@/ui/ports/storage'
import { renderTankPortBar } from '@/ui/ports/tank'
import { ui } from '@/ui/state'

export function renderPortsTabView(x: number, y: number, b: Building, force = false) {
  if (!b) return
  if (force) ui.storagePortLastSig = ''
  if (isChamber(b)) renderSmelterPortBar(x, y, b)
  else if (b.type === 'chamber_ext') renderChamberExtPortBar(x, y, b)
  else if (isTankBuilding(b) || b.type === 'tank_ext') renderTankPortBar(x, y, b)
  else if (b.type === 'gas_sep') renderGasSepPortBar(x, y, b)
  else if (b.type === 'electrolyzer') renderElectrolyzerPortBar(x, y, b)
  else if (b.type === 'storage') renderStoragePortBar(x, y, b)
  else if (isPipe(b)) renderPipePortBar(x, y, b)
  else if (b.type === 'heat_pipe') renderHeatPipePortBar(x, y, b)
  else if (b.type === 'heat_exchanger') renderHeatExchangerPortBar(x, y, b)
}
