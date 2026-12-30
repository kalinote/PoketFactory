import { ports } from './pathways'
import { buildingIcon } from '@/ui/icons'
import { COSTS } from '@/data/buildings'
import { element } from '@/ui/dom'
import { bindGuideBlueprintCanvas, renderBlueprintContainer } from '@/ui/guide/blueprints'
import { ui } from '@/ui/state'

import { BUILDING_GUIDES } from '@/data/guide/buildings'
export function renderGuideTab() {
  const listEl = element('dynamicGuideList')
  if (!listEl) return
  const all = BUILDING_GUIDES
  const q = ui.guideQuery.trim().toLowerCase()
  const filtered = all.filter((it) => {
    if (ui.guideFilter !== 'all' && it.cat !== ui.guideFilter) return false
    if (!q) return true
    return `${it.name} ${it.catName} ${it.spec} ${it.desc} ${it.tip} ${it.bp?.title || ''} ${it.k}`
      .toLowerCase()
      .includes(q)
  })

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="guide-block" style="text-align:center;color:#93a4c3;">未找到匹配的建筑指南</div>`
    return
  }

  const openItem = filtered.find((item) => item.k === ui.expandedGuideId)
  listEl.innerHTML = filtered
    .map((it) => {
      const isOpen = ui.expandedGuideId === it.k
      const cost = COSTS[it.k] ?? 0
      const badgeColor = it.pwr.includes('+') ? '#34d399' : it.pwr.includes('-') ? '#fbbf24' : '#94a3b8'
      const detailHtml = isOpen
        ? `
            <div class="recipe-chain">
              <div class="wiki-props">
                <div class="wiki-prop"><span class="wiki-prop-k">建造成本</span><span class="wiki-prop-v" style="color:#fbbf24;">$${cost}</span></div>
                <div class="wiki-prop"><span class="wiki-prop-k">电力属性</span><span class="wiki-prop-v">${it.pwr}</span></div>
                <div class="wiki-prop"><span class="wiki-prop-k">所属分类</span><span class="wiki-prop-v" style="font-family:inherit;">${it.catName}</span></div>
                <div class="wiki-prop"><span class="wiki-prop-k">核心规格</span><span class="wiki-prop-v" style="font-family:inherit;">${it.spec}</span></div>
              </div>
              <div class="chain-row"><span class="chain-label">功能说明:</span><span>${it.desc}</span></div>
              <div class="chain-row"><span class="chain-label">实用技巧:</span><span>${it.tip}</span></div>
              ${ports(it.k)}${renderBlueprintContainer(it.bp)}
            </div>
          `
        : ''
      return `
            <div class="recipe-card ${isOpen ? 'expanded' : ''}" data-gid="${it.k}">
              <div class="recipe-head">
                <div class="recipe-name">
                  <span style="font-size:11px;color:#93a4c3;font-weight:600;">[${it.catName}]</span>
                  <span>${buildingIcon(it.k)} ${it.name}</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <div class="recipe-val" style="color:${badgeColor};font-size:11px;white-space:nowrap;">$${cost} · ${it.pwr}</div>
                  <span class="recipe-chevron">▾</span>
                </div>
              </div>
              <div class="recipe-eq" style="color:#93a4c3;font-size:11px;">${it.spec}</div>
              ${detailHtml}
            </div>
          `
    })
    .join('')

  listEl.querySelectorAll<HTMLElement>('.recipe-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('.port-guide')) return
      const id = card.dataset.gid
      if (!id) return
      ui.expandedGuideId = ui.expandedGuideId === id ? null : id
      renderGuideTab()
    })
  })

  if (openItem && openItem.bp) {
    bindGuideBlueprintCanvas(openItem.bp)
  }
}
export function bindUiGuideBuildings() {
  element('guideSearchInput', 'input').addEventListener('input', () => {
    ui.guideQuery = element('guideSearchInput', 'input').value || ''
    renderGuideTab()
  })

  element('guideFilters')?.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest<HTMLElement>('.filter-pill') : null
    if (!btn) return
    ui.guideFilter = btn.dataset.gcat || 'all'
    document
      .querySelectorAll<HTMLElement>('#guideFilters .filter-pill')
      .forEach((b) => b.classList.toggle('active', b === btn))
    renderGuideTab()
  })
}
