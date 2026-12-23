import { isChamber } from '@/buildings/guards'
import type { Building } from '@/core/types/building'

import { drawMembraneView } from './membrane'
import { drawCellView } from './cell'
import { drawChamberView } from './chamber'
import { drawEquipmentView } from './equipment'
import { drawElectrolyzerView, drawPipeView } from './fluids'
import { drawAssemblerView, drawCasterView } from './processing'
import { drawStorageView } from './storage'
export function drawMachineObservation(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  footer: HTMLElement,
  b: Building,
  gx: number,
  gy: number,
  t: number,
) {
  const setFooter = (leftHtml: string, pill1: string, pill2: string, c1 = 'top-p', c2 = 'bot-p') => {
    if (!footer) return
    footer.innerHTML = `
            <div>${leftHtml}</div>
            <div class="tank-obs-pills">
              ${pill1 ? `<span class="tank-obs-pill ${c1}">${pill1}</span>` : ''}
              ${pill2 ? `<span class="tank-obs-pill ${c2}">${pill2}</span>` : ''}
            </div>`
  }

  const frame = { ctx, W, H, gx, gy, t, setFooter }
  if (isChamber(b) || b.type === 'chamber_ext') return drawChamberView(b, frame)
  if (b.type === 'pipe' || b.type === 'insulated_pipe' || b.type === 'hp_pipe' || b.type === 'valve')
    return drawPipeView(b, frame)
  if (b.type === 'storage') return drawStorageView(b, frame)
  if (b.type === 'caster') return drawCasterView(b, frame)
  if (b.type === 'assembler') return drawAssemblerView(b, frame)
  if (b.type === 'electrolyzer') return drawElectrolyzerView(b, frame)
  if (b.type === 'cell') return drawCellView(b, frame)
  if (b.type === 'membrane') return drawMembraneView(b, frame)
  drawEquipmentView(b, frame)
}
