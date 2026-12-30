import { routeText, ports } from './pathways'
import { normalizeQuery, showBook, tokenIcon } from './library'
import { recipesFor, recipeTitle } from './tree'
import { buildingIcon } from '@/ui/icons'
import { formatMass, formatVolume, getItemVolumeCm3 } from '@/buildings/items'
import { COSTS } from '@/data/buildings'
import { FLUIDS } from '@/data/fluids'
import { fusionRules } from '@/data/phase'
import { SUBSTANCES } from '@/data/species'
import { ITEMS } from '@/data/items'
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
      icon: `<b style="color:${el.color}">${el.symbol}</b>`,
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
    const solid = fusionRules.get(k)
    const kindName = def.kind === 'liquid' ? '液态流体' : '气态介质'
    list.push({
      id: 'fl_' + k,
      category: 'fluid',
      icon: tokenIcon(k, true),
      tag: `${kindName}`,
      title: `${def.name} (${def.formula})`,
      badge: `ρ ${def.density >= 0.01 ? def.density.toFixed(2) : def.density}`,
      badgeColor: def.color,
      sub: `cp ${+def.cp.toFixed(4)} J/(g·K) · ${def.phaseLimit ? def.phaseLimit : `熔 ${def.meltC}°C · ${def.triplePBar ? '升华' : '沸'} ${def.boilC}°C`}`,
      searchText: `${def.name} ${def.formula} ${k} ${def.substance} ${solid?.solidName ?? ''} ${kindName} 流体 气体 沸点 熔点`,
      renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">化学式</span><span class="wiki-prop-v">${def.formula}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">默认温度</span><span class="wiki-prop-v">${def.defaultTemp}°C</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">标准密度 ρ</span><span class="wiki-prop-v">${def.density} g/cm³</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">比热容 cₚ</span><span class="wiki-prop-v">${+def.cp.toFixed(4)} J/(g·K)</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">汽化焓 ΔH_vap</span><span class="wiki-prop-v">${def.dHvap ? def.dHvap + ' J/mol' : '无独立数据'}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">导热系数</span><span class="wiki-prop-v">${def.conductivity} W/(m·K)</span></div>
                  ${def.kind === 'liquid' ? `<div class="wiki-prop"><span class="wiki-prop-k">动力黏度</span><span class="wiki-prop-v">${def.viscosity} mPa·s</span></div>` : ''}
                  ${def.kind === 'gas' ? `<div class="wiki-prop"><span class="wiki-prop-k">绝热指数 γ</span><span class="wiki-prop-v">${def.gamma}</span></div>` : ''}
                  ${
                    solid
                      ? `<div class="wiki-prop"><span class="wiki-prop-k">${solid.solidName} · 熔点</span><span class="wiki-prop-v">${def.meltC} °C</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">熔化焓</span><span class="wiki-prop-v">${SUBSTANCES[solid.id]!.dHfus} J/mol</span></div>`
                      : ''
                  }
                  ${typeof def.critTempC === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">临界温度</span><span class="wiki-prop-v">${def.critTempC}°C</span></div>` : ''}
                  ${typeof def.critPressBar === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">临界压力</span><span class="wiki-prop-v">${def.critPressBar} bar</span></div>` : ''}
                  ${typeof def.liqDensity === 'number' ? `<div class="wiki-prop"><span class="wiki-prop-k">液态密度</span><span class="wiki-prop-v">${def.liqDensity} g/cm³</span></div>` : ''}
                </div>
                ${def.phaseLimit ? `<div class="chain-row">${def.phaseLimit}</div>` : ''}
                ${def.phaseLimit ? '' : renderPhaseCurveSvg('fluid', k, def)}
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
      icon: tokenIcon(k),
      tag: '固态物质',
      title: def.formula ? `${def.name} (${def.formula})` : def.name,
      badge: `$${def.value} · ${formatMass(def.massG)}`,
      badgeColor: def.color,
      sub: `ρ ${def.density} g/cm³ · ${formatVolume(vol)} · cp ${+def.cp.toFixed(4)} J/(g·K)`,
      searchText: `${def.name} ${def.formula || ''} ${k} 固体 矿石 金属 产物`,
      renderDetail: () => `
              <div class="recipe-chain">
                <div class="wiki-props">
                  <div class="wiki-prop"><span class="wiki-prop-k">单件质量</span><span class="wiki-prop-v">${formatMass(def.massG)}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">单件体积</span><span class="wiki-prop-v">${formatVolume(vol)}</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">密度 ρ</span><span class="wiki-prop-v">${def.density} g/cm³</span></div>
                  <div class="wiki-prop"><span class="wiki-prop-k">比热容 cₚ</span><span class="wiki-prop-v">${+def.cp.toFixed(4)} J/(g·K)</span></div>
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

let catalog: ReturnType<typeof getWikiEntries> | undefined
export function renderWikiTab() {
  const q = normalizeQuery(ui.wikiQuery)
  const entries = (catalog ??= getWikiEntries())
    .filter(
      (it) =>
        (ui.wikiFilter === 'all' || it.category === ui.wikiFilter) &&
        normalizeQuery([it.title, it.tag, it.sub, it.searchText].join(' ')).includes(q),
    )
    .map((it) => ({
      id: it.id,
      name: it.title,
      icon: it.icon,
      meta: it.tag + ' · ' + it.badge,
      detail: () => {
        const key = it.id.slice(3)
        const recipes =
          it.category === 'solid' || it.category === 'fluid' ? recipesFor(key, it.category === 'fluid') : []
        return `${it.category === 'solid' || it.category === 'fluid' ? routeText(key) : it.category === 'machine' ? ports(key) : ''}<p class="process-note">${it.sub}</p>
 ${recipes.length ? `<h3>关联配方</h3><div class="link-strip">${recipes.map((r) => `<button data-to-recipe="${r.id}">${recipeTitle(r)} ›</button>`).join('')}</div>` : ''}

 ${it.renderDetail()}`
      },
    }))
  showBook('wiki', entries, ui.expandedWikiId, (id) => {
    ui.expandedWikiId = id
    renderWikiTab()
  })
}
