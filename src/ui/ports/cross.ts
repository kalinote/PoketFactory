import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import { element } from '@/ui/dom'
import { PORT_MACHINE_META } from '@/ui/ports/layout'

export interface PortNode {
  arrow: string
  role: string
  nb: string
  onClick: () => void
  cls?: string
  selected?: boolean
  style?: string
  roleStyle?: string
  title?: string
  filterBadge?: string
}
export function renderPortCrossDiagram(
  x: number,
  y: number,
  b: Building,
  ports: PortNode[],
  hintText: string,
) {
  const gridEl = element('portsCrossGrid')
  if (!gridEl) return
  const hintEl = element('portsPaneHint')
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
  for (const d of DIRECTIONS) {
    const p = requiredAt(ports, d)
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
