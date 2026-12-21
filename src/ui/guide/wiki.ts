import { buildingIcon } from '@/ui/icons'
import { formatMass, formatVolume, getItemVolumeCm3 } from '@/buildings/items'
import { COSTS } from '@/data/buildings'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { element } from '@/ui/dom'
import { ui } from '@/ui/state'

import { MACHINE_SPECS, WIKI_ELEMENTS } from '@/data/guide/wiki'
import { renderPhaseCurveSvg } from './phaseCurve'
function getWikiEntries() {
  const list = []
  // 1. Elements
  for (const el of WIKI_ELEMENTS) {
    list.push({
      id: el.id,
      category: 'element',
      tag: `元素 · 原子序数 ${el.z}`,
      title: `${el.name} (${el.symbol})`,
      badge: el.mass,
      badgeColor: el.color,
      sub: el.role,
      searchText: `${el.name} ${el.symbol} ${el.role} ${el.compounds} 元素`,
      renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">元素符号</span><span class="wiki-prop-v">${el.symbol}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">原子序数</span><span class="wiki-prop-v">${el.z}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">相对原子质量</span><span class="wiki-prop-v">${el.mass}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">主要定位</span><span class="wiki-prop-v" style="font-family:inherit;">${el.role.slice(0, 8)}</span></div>
                </div>
                <div class="chain-row"><span class="chain-label">相关物质:</span><span>${el.compounds}</span></div>
              </div>
            `,
    })
  }

  // 2. Fluids & Gases
  for (const [k, def] of Object.entries(FLUIDS)) {
    const kindName = def.kind === 'liquid' ? '液态流体' : '气态介质'
    list.push({
      id: 'fl_' + k,
      category: 'fluid',
      tag: `${kindName}`,
      title: `${def.name} (${def.formula})`,
      badge: `ρ ${def.density >= 0.01 ? def.density.toFixed(2) : def.density}`,
      badgeColor: def.color,
      sub: `cp ${def.cp} J/(g·K) · 熔 ${def.meltC}°C · 沸 ${def.boilC}°C`,
      searchText: `${def.name} ${def.formula} ${k} ${kindName} 流体 气体 沸点 熔点`,
      renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">化学式</span><span class="wiki-prop-v">${def.formula}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">默认温度</span><span class="wiki-prop-v">${def.defaultTemp}°C</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">标准密度 ρ</span><span class="wiki-prop-v">${def.density} g/cm³</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">比热容 cₚ</span><span class="wiki-prop-v">${def.cp} J/(g·K)</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">汽化焓 ΔH_vap</span><span class="wiki-prop-v">${def.dHvap} J/mol</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">绝热指数 γ</span><span class="wiki-prop-v">${def.gamma}</span></div>
                  ${typeof def.critTempC === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">临界温度</span><span class="wiki-prop-v">${def.critTempC}°C</span></div>` : ''}
                  ${typeof def.critPressBar === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">临界压力</span><span class="wiki-prop-v">${def.critPressBar} bar</span></div>` : ''}
                  ${typeof def.liqDensity === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">液态密度</span><span class="wiki-prop-v">${def.liqDensity} g/cm³</span></div>` : ''}
                </div>
                ${renderPhaseCurveSvg('fluid', k, def)}
              </div>
            `,
    })
  }

  // 3. Solid Substances & Products
  for (const [k, def] of Object.entries(ITEMS)) {
    const vol = getItemVolumeCm3(k)
    list.push({
      id: 'it_' + k,
      category: 'solid',
      tag: '固态物质',
      title: def.formula ? `${def.name} (${def.formula})` : def.name,
      badge: `$${def.value} · ${formatMass(def.massG)}`,
      badgeColor: def.color,
      sub: `ρ ${def.density} g/cm³ · ${formatVolume(vol)} · cp ${def.cp} J/(g·K)`,
      searchText: `${def.name} ${def.formula || ''} ${k} 固体 矿石 金属 产物`,
      renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">单件质量</span><span class="wiki-prop-v">${formatMass(def.massG)}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">单件体积</span><span class="wiki-prop-v">${formatVolume(vol)}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">密度 ρ</span><span class="wiki-prop-v">${def.density} g/cm³</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">比热容 cₚ</span><span class="wiki-prop-v">${def.cp} J/(g·K)</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">交易单价</span><span class="wiki-prop-v" style="color:#fbbf24;">$${def.value}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">常压相变</span><span class="wiki-prop-v">${def.sublimes ? `升华 ${def.sublimeC}°C` : `熔 ${def.meltC}°C`}</span></div>
                  ${typeof def.decompC === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">热分解温度</span><span class="wiki-prop-v">~${def.decompC}°C</span></div>` : ''}
                  ${typeof def.boilC === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">常压沸点</span><span class="wiki-prop-v">${def.boilC}°C</span></div>` : ''}
                </div>
                ${renderPhaseCurveSvg('solid', k, def)}
              </div>
            `,
    })
  }

  // 4. All Machines & Facilities
  for (const m of MACHINE_SPECS) {
    const cost = COSTS[m.k] ?? 0
    list.push({
      id: 'mc_' + m.k,
      category: 'machine',
      tag: `${m.cat}`,
      title: m.name,
      icon: buildingIcon(m.k),
      badge: `$${cost} · ${m.pwr}`,
      badgeColor: m.pwr.includes('+') ? '#34d399' : m.pwr.includes('-') ? '#fbbf24' : '#94a3b8',
      sub: m.spec,
      searchText: `${m.name} ${m.cat} ${m.spec} ${m.desc} ${m.k} 机械 建筑`,
      renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">建造成本</span><span class="wiki-prop-v" style="color:#fbbf24;">$${cost}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">电力属性</span><span class="wiki-prop-v">${m.pwr}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">所属分类</span><span class="wiki-prop-v" style="font-family:inherit;">${m.cat}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">关键规格</span><span class="wiki-prop-v" style="font-family:inherit;">${m.spec}</span></div>
                </div>
                <div class="chain-row"><span class="chain-label">功能说明:</span><span>${m.desc}</span></div>
              </div>
            `,
    })
  }
  return list
}

export function renderWikiTab() {
  const all = getWikiEntries()
  const q = ui.wikiQuery.trim().toLowerCase()
  const filtered = all.filter((it) => {
    if (ui.wikiFilter !== 'all' && it.category !== ui.wikiFilter) return false
    if (!q) return true
    return `${it.title} ${it.tag} ${it.sub} ${it.searchText}`.toLowerCase().includes(q)
  })

  const listEl = element('dynamicWikiList')
  if (!listEl) return
  if (filtered.length === 0) {
    listEl.innerHTML = `<div style="text-align:center;color:#93a4c3;font-size:12px;padding:18px 0;">未找到匹配的百科词条</div>`
    return
  }

  listEl.innerHTML = filtered
    .map((it) => {
      const isExp = ui.expandedWikiId === it.id
      return `
            <div class="recipe-card ${isExp ? 'expanded' : ''}" data-wid="${it.id}">
              <div class="recipe-card-top">
                <div class="recipe-left">
                  <div class="recipe-meta-row">
                    <span class="machine-tag">${it.tag}</span>
                    <span>${isExp ? '▾ 收起' : '▸ 展开属性' + (it.category === 'fluid' || it.category === 'solid' ? '/曲线' : '')}</span>
                  </div>
                  <div class="recipe-formula" style="font-weight:800;">${'icon' in it ? it.icon : ''}${it.title}</div>
                  <div style="font-size:11px;color:#93a4c3;margin-top:2px;">${it.sub}</div>
                </div>
                <div class="recipe-val" style="color:${it.badgeColor};font-size:11px;white-space:nowrap;">${it.badge}</div>
              </div>
              ${isExp ? it.renderDetail() : ''}
            </div>
          `
    })
    .join('')

  listEl.querySelectorAll<HTMLElement>('.recipe-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.dataset.wid
      if (!id) return
      ui.expandedWikiId = ui.expandedWikiId === id ? null : id
      renderWikiTab()
    })
  })
}
