import { PORT_MACHINE_META } from '@/ui/ports/layout'
import { isPipeType, isThermalChamber } from '@/buildings/kinds'
import { isTank } from '@/buildings/tanks'
import { renderChamberExtPortBar, renderSmelterPortBar } from '@/ui/ports/chamber'
import { renderElectrolyzerPortBar } from '@/ui/ports/electrolyzer'
import { renderGasSepPortBar } from '@/ui/ports/separator'
import { renderHeatExchangerPortBar, renderHeatPipePortBar, renderPipePortBar } from '@/ui/ports/pipe'
import { renderStoragePortBar } from '@/ui/ports/storage'
import { renderTankPortBar } from '@/ui/ports/tank'
import { ui } from '@/ui/state'

export function renderPortCrossDiagram(x, y, b, ports, hintText) {
  const gridEl = document.getElementById('portsCrossGrid')
  if (!gridEl) return
  const hintEl = document.getElementById('portsPaneHint')
  if (hintEl && hintText) hintEl.textContent = hintText

  gridEl.innerHTML = ''
  const meta = PORT_MACHINE_META[b.type] || { icon: '⚙️', name: b.type, sub: '4向接口' }

  const center = document.createElement('div')
  center.className = 'port-center-card'
  center.innerHTML = `
          <div class="port-center-icon">${meta.icon}</div>
          <div class="port-center-name">${meta.name}</div>
          <div class="port-center-sub">(${x + 1}, ${y + 1}) · ${meta.sub}</div>
        `
  gridEl.appendChild(center)

  const dirNames = ['上', '右', '下', '左']
  for (let d = 0; d < 4; d++) {
    const p = ports[d]
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `port-node dir-${d}` + (p.cls ? ` ${p.cls}` : '') + (p.selected ? ' is-selected' : '')
    if (p.style) btn.style.cssText = p.style
    if (p.title) btn.title = p.title
    btn.innerHTML = `
            <div class="port-node-top">
              <span style="color:#93a4c3;">${dirNames[d]}</span>
              <span class="port-node-arrow">${p.arrow}</span>
            </div>
            <div class="port-node-role" ${p.roleStyle ? `style="${p.roleStyle}"` : ''}>${p.role}</div>
            ${p.filterBadge || ''}
            <div class="port-node-nb">${p.nb}</div>
          `
    btn.addEventListener('click', p.onClick)
    gridEl.appendChild(btn)
  }
}

export function renderPortsTabView(x, y, b, force = false) {
  if (!b) return
  if (force) ui.storagePortLastSig = ''
  if (isThermalChamber(b.type)) renderSmelterPortBar(x, y, b)
  else if (b.type === 'chamber_ext') renderChamberExtPortBar(x, y, b)
  else if (isTank(b.type) || b.type === 'tank_ext') renderTankPortBar(x, y, b)
  else if (b.type === 'gas_sep') renderGasSepPortBar(x, y, b)
  else if (b.type === 'electrolyzer') renderElectrolyzerPortBar(x, y, b)
  else if (b.type === 'storage') renderStoragePortBar(x, y, b)
  else if (isPipeType(b.type)) renderPipePortBar(x, y, b)
  else if (b.type === 'heat_pipe') renderHeatPipePortBar(x, y, b)
  else if (b.type === 'heat_exchanger') renderHeatExchangerPortBar(x, y, b)
}
