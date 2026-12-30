import { catalog, siteTools } from '@/data/tools'
import { normalizeQuery } from './library'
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
  const q = normalizeQuery(ui.guideQuery)
  const sites = Object.entries(catalog)
    .flatMap(([key, group]) =>
      'sites' in group && (ui.guideFilter === 'all' || ui.guideFilter === key)
        ? group.sites
            .filter((id) => normalizeQuery(group.label + siteTools[id].name + siteTools[id].hint).includes(q))
            .map((id) => {
              const item = siteTools[id]
              const chapter = item.group === 'earth' ? '0' : id === 'post' ? '7' : '1'
              return `<section class="recipe-card site-guide"><strong>${group.label} · ${item.name}</strong><p>${item.hint}</p><div class="link-strip"><button data-guide-site="${id}">选用${item.name} ›</button><button data-to-structure="${chapter}">看结构 ›</button></div></section>`
            })
        : [],
    )
    .join('')
  const filtered = all.filter((it) => {
    if (ui.guideFilter !== 'all' && it.cat !== ui.guideFilter) return false
    if (!q) return true
    return normalizeQuery(
      `${it.name} ${it.catName} ${it.spec} ${it.desc} ${it.tip} ${it.bp?.title || ''} ${it.k}`,
    ).includes(q)
  })

  if (!sites && filtered.length === 0) {
    listEl.innerHTML = `<div class="guide-block" style="text-align:center;color:#93a4c3;">未找到匹配的建筑指南</div>`
    return
  }

  const openItem = filtered.find((item) => item.k === ui.expandedGuideId)
  listEl.innerHTML =
    filtered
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
      .join('') + sites

  listEl.querySelectorAll<HTMLElement>('[data-gid]').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target instanceof Element && e.target.closest('button,.port-guide')) return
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
  element('guideFilters').innerHTML =
    '<button class="filter-pill active" data-gcat="all">全部</button>' +
    Object.entries(catalog)
      .map(([key, item]) => `<button class="filter-pill" data-gcat="${key}">${item.label}</button>`)
      .join('')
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
