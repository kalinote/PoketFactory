import {
  BELT_SPEED,
  CELL_MAX_KW,
  CHAMBER_BASE_VOL_L,
  CHAMBER_EXT_VOL_L,
  CHAMBER_MOD_ROLES,
  ELECTROLYZER_WATER_LS,
  FURNACE_BURN_TIME,
  GAS_SEP_RATE_SLS,
  HIGH_MAX_BAR,
  HYDRO_MAX_KW,
  INTAKE_MAX_RPM,
  INTAKE_MIN_RPM,
  LOW_MAX_BAR,
  MINER_TIME,
  PACKER_MAX_ITEMS,
  PIPE_CAP_L,
  PUMP_RATE_LS,
  P_ATM_BAR,
  REGULATOR_MAX_KW,
  STEAM_TRAP_RATE_LS,
  STORAGE_CAP,
  TANK_CAP_L,
  TANK_SOLID_CAP,
  TURBINE_MAX_KW,
  VENT_RATE_SLS,
} from '@/data/balance'
import { COSTS, POWER_DEMAND, RELAY_RANGE, SOLAR_OUTPUT, TERMINAL_SUPPLY_RADIUS } from '@/data/buildings'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { formatMass, formatVolume, getItemVolumeCm3 } from '@/buildings/items'
import { formatPower } from '@/core/format'
import { getFluidPhasePoints } from '@/simulation/fluid/properties'
import { getSubstancePhasePoints } from '@/simulation/chemistry/phase'
import { ui } from '@/ui/state'

const WIKI_ELEMENTS = [
  {
    id: 'el_H',
    symbol: 'H',
    z: 1,
    name: '氢',
    mass: '1.008 u',
    color: '#f472b6',
    role: '清洁还原剂、合成燃料与燃料电池核心元素',
    compounds: 'H₂(氢气)、H₂O(水/水蒸气)、H₂SO₄(硫酸)、CH₃OH(甲醇)',
  },
  {
    id: 'el_C',
    symbol: 'C',
    z: 6,
    name: '碳',
    mass: '12.011 u',
    color: '#94a3b8',
    role: '基础燃料、还原剂与有机合成骨架元素',
    compounds: '煤炭(C)、CO(一氧化碳)、CO₂(二氧化碳)、CH₃OH(甲醇)',
  },
  {
    id: 'el_O',
    symbol: 'O',
    z: 8,
    name: '氧',
    mass: '15.999 u',
    color: '#22d3ee',
    role: '氧化剂与燃烧/焙烧/燃料电池核心介质',
    compounds: 'O₂(氧气)、H₂O、CO、CO₂、Fe₂O₃、PbO₂、H₂SO₄、CH₃OH',
  },
  {
    id: 'el_S',
    symbol: 'S',
    z: 16,
    name: '硫',
    mass: '32.06 u',
    color: '#facc15',
    role: '硫化矿伴生元素与接触法硫酸化工核心',
    compounds: 'CuFeS₂(黄铜矿)、PbS(方铅矿)、SO₂(二氧化硫)、H₂SO₄(硫酸)、PbSO₄(硫酸铅)',
  },
  {
    id: 'el_Fe',
    symbol: 'Fe',
    z: 26,
    name: '铁',
    mass: '55.845 u',
    color: '#cbd5e1',
    role: '结构金属、原电池负极与齿轮/电路核心材料',
    compounds: 'Fe₂O₃(赤铁矿)、FeO(氧化亚铁)、Fe(铁锭)、齿轮组、电路板',
  },
  {
    id: 'el_Cu',
    symbol: 'Cu',
    z: 29,
    name: '铜',
    mass: '63.546 u',
    color: '#fb923c',
    role: '高导电金属、原电池正极与电子核心材料',
    compounds: 'CuFeS₂(黄铜矿)、Cu(铜锭)、电路板、智能核心',
  },
  {
    id: 'el_Pb',
    symbol: 'Pb',
    z: 82,
    name: '铅',
    mass: '207.2 u',
    color: '#818cf8',
    role: '高密度低熔点重金属与可逆铅酸蓄电池电极核心',
    compounds: 'PbS(方铅矿)、Pb(铅锭/液态铅)、PbO₂(二氧化铅)、PbSO₄(硫酸铅)',
  },
]

function fmtTempVal(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)) + '°C'
}

function renderPhaseCurveSvg(kind, key, def) {
  const pressures = []
  for (let p = 0; p <= 80; p += 5) pressures.push(p)
  const meltPts = []
  const boilPts = []
  const allTemps = []

  for (const p of pressures) {
    const pts = kind === 'fluid' ? getFluidPhasePoints(key, p) : getSubstancePhasePoints(key, p)
    if (typeof pts.meltC === 'number' && Number.isFinite(pts.meltC)) {
      meltPts.push({ p, t: pts.meltC })
      allTemps.push(pts.meltC)
    }
    if (typeof pts.boilC === 'number' && Number.isFinite(pts.boilC)) {
      // For CO2, boiling curve only exists between triple point (~4.17 bar gauge) and critical point (~72.8 bar gauge)
      if (key === 'co2') {
        const pAbs = P_ATM_BAR + p
        if (pAbs >= 5.18 && pAbs <= 73.8) {
          boilPts.push({ p, t: pts.boilC })
          allTemps.push(pts.boilC)
        }
      } else {
        boilPts.push({ p, t: pts.boilC })
        allTemps.push(pts.boilC)
      }
    }
  }

  const hasSublime = def.sublimes && typeof def.sublimeC === 'number'
  const hasDecomp = typeof def.decompC === 'number'
  if (hasSublime) allTemps.push(def.sublimeC)
  if (hasDecomp) allTemps.push(def.decompC)
  if (typeof def.critTempC === 'number') allTemps.push(def.critTempC)

  if (allTemps.length === 0) return ''

  let tMin = Math.min(...allTemps)
  let tMax = Math.max(...allTemps)
  const span = Math.max(20, tMax - tMin)
  tMin -= span * 0.14
  tMax += span * 0.14

  const W = 340,
    H = 132
  const padL = 44,
    padR = 14,
    padT = 10,
    padB = 24
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const xOf = (p) => padL + (p / 80) * plotW
  const yOf = (t) => padT + (1 - (t - tMin) / Math.max(1e-5, tMax - tMin)) * plotH

  const pathFrom = (arr) =>
    arr.map((pt, i) => `${i === 0 ? 'M' : 'L'}${xOf(pt.p).toFixed(1)},${yOf(pt.t).toFixed(1)}`).join(' ')

  const yTicks = [0, 0.5, 1].map((f) => tMin + f * (tMax - tMin))
  const xTicks = [0, 10, 40, 80]

  let svgInner = ''
  // Gridlines & Y labels
  for (const tv of yTicks) {
    const yy = yOf(tv).toFixed(1)
    svgInner += `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#1e293b" stroke-width="1" />`
    svgInner += `<text x="${padL - 4}" y="${Number(yy) + 3}" text-anchor="end" fill="#64748b" font-size="9" font-family="ui-monospace,monospace">${Math.round(tv)}°</text>`
  }
  // X labels
  for (const pv of xTicks) {
    const xx = xOf(pv).toFixed(1)
    svgInner += `<line x1="${xx}" y1="${padT}" x2="${xx}" y2="${H - padB}" stroke="#1e293b" stroke-width="1" stroke-dasharray="${pv === 10 ? '2,2' : 'none'}" />`
    svgInner += `<text x="${xx}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="9" font-family="ui-monospace,monospace">${pv}bar</text>`
  }
  // Axes
  svgInner += `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="#334155" stroke-width="1.2" />`
  svgInner += `<line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#334155" stroke-width="1.2" />`

  // Melt curve
  if (meltPts.length >= 2) {
    svgInner += `<path d="${pathFrom(meltPts)}" fill="none" stroke="#f59e0b" stroke-width="2" />`
    for (const pv of xTicks) {
      const found = meltPts.find((pt) => pt.p === pv)
      if (found)
        svgInner += `<circle cx="${xOf(found.p).toFixed(1)}" cy="${yOf(found.t).toFixed(1)}" r="2.6" fill="#fbbf24" />`
    }
  }
  // Boil curve
  if (boilPts.length >= 2) {
    svgInner += `<path d="${pathFrom(boilPts)}" fill="none" stroke="#38bdf8" stroke-width="2" />`
    for (const pv of [0, 10, 40, 70, 80]) {
      const found = boilPts.find((pt) => pt.p === pv)
      if (found)
        svgInner += `<circle cx="${xOf(found.p).toFixed(1)}" cy="${yOf(found.t).toFixed(1)}" r="2.6" fill="#7dd3fc" />`
    }
  }
  // Sublimation / Decomposition horizontal dashed line
  if (hasSublime) {
    const yy = yOf(def.sublimeC).toFixed(1)
    svgInner += `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#c084fc" stroke-width="1.6" stroke-dasharray="4,3" />`
  }
  if (hasDecomp) {
    const yy = yOf(def.decompC).toFixed(1)
    svgInner += `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#f43f5e" stroke-width="1.4" stroke-dasharray="4,3" />`
  }
  // Critical point dot
  if (typeof def.critTempC === 'number' && typeof def.critPressBar === 'number') {
    const cpGauge = Math.max(0, Math.min(80, def.critPressBar - P_ATM_BAR))
    const cx = xOf(cpGauge).toFixed(1)
    const cy = yOf(def.critTempC).toFixed(1)
    svgInner += `<circle cx="${cx}" cy="${cy}" r="3.5" fill="#c084fc" stroke="#f5d0fe" stroke-width="1.2" />`
  }

  // Exact pressure readout table (0 / 10 / 40 / 80 bar)
  const tableRows = xTicks.map((pv) => {
    const pts = kind === 'fluid' ? getFluidPhasePoints(key, pv) : getSubstancePhasePoints(key, pv)
    let boilStr = fmtTempVal(pts.boilC)
    if (key === 'co2') {
      const pAbs = P_ATM_BAR + pv
      if (pAbs < 5.18) boilStr = '-78.5°C(升华)'
      else if (pAbs > 73.8) boilStr = '超临界'
    }
    const meltStr = hasSublime ? '升华' : fmtTempVal(pts.meltC)
    return { p: pv, meltStr, boilStr }
  })

  const legendItems = []
  if (meltPts.length >= 2) legendItems.push('<span style="color:#fbbf24;">━ 熔点 Tₘ</span>')
  if (boilPts.length >= 2) legendItems.push('<span style="color:#38bdf8;">━ 沸点 T_b</span>')
  if (hasSublime) legendItems.push('<span style="color:#c084fc;">╌ 升华</span>')
  if (hasDecomp) legendItems.push('<span style="color:#fb7185;">╌ 热分解</span>')
  if (typeof def.critTempC === 'number') legendItems.push('<span style="color:#c084fc;">● 临界点</span>')

  return `
          <div class="phase-chart-box">
            <div class="phase-chart-head">
              <span style="font-weight:700;color:#cbd5e1;">📈 压力-相变温度曲线 (0~80 bar 表压)</span>
              <div class="phase-legend">${legendItems.join('')}</div>
            </div>
            <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">${svgInner}</svg>
            <table class="phase-table">
              <thead>
                <tr><th>表压</th>${tableRows.map((r) => `<th>${r.p} bar</th>`).join('')}</tr>
              </thead>
              <tbody>
                <tr><td style="color:#fbbf24;font-weight:700;">熔点</td>${tableRows.map((r) => `<td>${r.meltStr}</td>`).join('')}</tr>
                <tr><td style="color:#38bdf8;font-weight:700;">沸点</td>${tableRows.map((r) => `<td>${r.boilStr}</td>`).join('')}</tr>
              </tbody>
            </table>
          </div>
        `
}

function getWikiEntries() {
  const list = []
  // 1. Elements
  for (const el of WIKI_ELEMENTS) {
    list.push({
      id: el.id,
      category: 'element',
      tag: `⚛️ 元素 · 原子序数 ${el.z}`,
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
      tag: `🧪 ${kindName}`,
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
      tag: '🪨 固态物质',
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
  const machineSpecs = [
    {
      k: 'miner',
      icon: '⛏️',
      name: '采矿机',
      cat: '生产',
      pwr: `-${formatPower(POWER_DEMAND.miner)}`,
      spec: `${MINER_TIME}s/次 · 仅放于矿脉`,
      desc: '自动开采铁矿、铜矿、煤炭或方铅矿并朝输出方向推送。',
    },
    {
      k: 'pump',
      icon: '💧',
      name: '液体泵',
      cat: '生产',
      pwr: `-${formatPower(POWER_DEMAND.pump)}`,
      spec: `${PUMP_RATE_LS}L/s · 扬程 2.8bar`,
      desc: `放置在水域上抽取 ${FLUIDS.water.defaultTemp}°C 液态水并建立低压管网水头压力。`,
    },
    {
      k: 'intake',
      icon: '🌬️',
      name: '鼓风机',
      cat: '生产',
      pwr: `-${formatPower(POWER_DEMAND.intake)}`,
      spec: `${INTAKE_MIN_RPM}~${INTAKE_MAX_RPM} RPM · 供氧/吹风`,
      desc: `支持转速无级调节，泵入当前环境温度的氧气至管道/反应腔，或直接向环境吹风（前方 3 格风道）加速温度扩散与散热。`,
    },
    {
      k: 'furnace',
      icon: '🧱',
      name: '火炉',
      cat: '制造',
      pwr: '0kW (燃煤升温)',
      spec: `燃煤 ${FURNACE_BURN_TIME}s/煤 · 最高 980°C · ${CHAMBER_BASE_VOL_L}L`,
      desc: '无需接电的燃煤热化学反应腔，投入煤炭点火即可升温至 980°C，支持全部涌现反应、同腔串联与扩展腔体拼接。',
    },
    {
      k: 'smelter',
      icon: '🔥',
      name: '电热反应腔',
      cat: '制造',
      pwr: `-${formatPower(POWER_DEMAND.smelter)}`,
      spec: `无级温控(至1800°C/无上限) · ${CHAMBER_BASE_VOL_L}L`,
      desc: '电加热热化学腔室，支持目标温度与背压滑块无级调节，依据实时腔温、腔压与腔内物质自动触发相变与化学反应，支持同腔串联与扩展腔体拼接。',
    },
    {
      k: 'chamber_ext',
      icon: '🧩',
      name: '扩展腔体模块',
      cat: '制造(附属)',
      pwr: '0kW (无源)',
      spec: `${CHAMBER_MOD_ROLES.length}种功能 · +${CHAMBER_EXT_VOL_L}L/格`,
      desc: '从反应腔详情页拼接，不额外耗电。可切换：接口扩容区(+4固/1200SL气)、催化加速区(-80°C活化温/+35%速率)、保温增压区(散热减半/+5bar耐压)。',
    },
    {
      k: 'electrolyzer',
      icon: '⚗️',
      name: '电解槽',
      cat: '制造',
      pwr: `-${formatPower(POWER_DEMAND.electrolyzer)}`,
      spec: `${ELECTROLYZER_WATER_LS}L/s 水 → 2:1 H₂/O₂`,
      desc: '通电电解液态水，按 2:1 摩尔比输出纯净氢气与氧气，支持四向端口独立配置。',
    },
    {
      k: 'gas_sep',
      icon: '🔬',
      name: '气体分离阀',
      cat: '制造',
      pwr: `-${formatPower(POWER_DEMAND.gas_sep)}`,
      spec: `${GAS_SEP_RATE_SLS}SL/s · 端口按气种筛选`,
      desc: '从混合气体中按各出口勾选的目标纯气(CO/CO₂/O₂/H₂/蒸汽/SO₂)精准分离出纯气与余气，不改变化学组成。',
    },
    {
      k: 'caster',
      icon: '🏗️',
      name: '铸造机',
      cat: '制造',
      pwr: `-${formatPower(POWER_DEMAND.caster)}`,
      spec: '2.0L 液态成型 · 实时物性计算',
      desc: '将任意单种或混合液态物质（金属、合金、水、液态 SO₂ 等）冷却凝固铸造成齿轮，实时计算熔点、强度与导电率。',
    },
    {
      k: 'assembler',
      icon: '⚙️',
      name: '组装机',
      cat: '制造',
      pwr: `-${formatPower(POWER_DEMAND.assembler)}`,
      spec: '电路板 / 智能核心 · 继承余温',
      desc: '将固态金属锭与铸造齿轮等中间件合成为电路板或智能核心，产物按质量加权继承入料温度。',
    },
    {
      k: 'belt',
      icon: '➡️',
      name: '传送带',
      cat: '物流',
      pwr: '0kW',
      spec: `${BELT_SPEED} 格/秒 · 暴露换热`,
      desc: '运送固态物品并与环境空气实时换热，支持滑动铺设与自动拐弯。',
    },
    {
      k: 'insulated_belt',
      icon: '🚇',
      name: '隧道传送带',
      cat: '物流',
      pwr: '0kW',
      spec: `${BELT_SPEED} 格/秒 · 完全隔热`,
      desc: '陶瓷保温隧道传送带，彻底隔绝带上物品与空气及周边建筑的热交换，保护低温铸件不融化、高温坯料不失温。',
    },
    {
      k: 'splitter',
      icon: '🔀',
      name: '分流器',
      cat: '物流',
      pwr: '0kW',
      spec: '3路轮流均分',
      desc: '将输入物品交替分配至前/左/右三个出口，可直接覆盖传送带。',
    },
    {
      k: 'merger',
      icon: '🔗',
      name: '合流器',
      cat: '物流',
      pwr: '0kW',
      spec: '6种调度模式',
      desc: '支持合流、同步、左/中/右优先与随机 6 种多路合流策略。',
    },
    {
      k: 'storage',
      icon: '📦',
      name: '缓存箱',
      cat: '物流',
      pwr: '0kW',
      spec: `容量 ${STORAGE_CAP} 件`,
      desc: '四向端口自由配置输入/输出，支持按项、自定义数量或一键清空。',
    },
    {
      k: 'packer',
      icon: '🎁',
      name: '打包机',
      cat: '物流',
      pwr: '0kW',
      spec: `最多 ${PACKER_MAX_ITEMS} 件/包 · 定时/定量 · 打包/解包切换`,
      desc: '将最多 16 个物品打包为 1 个货包，支持定时发包与定量发包；单机可随时切换解包模式。',
    },
    {
      k: 'bottler',
      icon: '🧴',
      name: '灌装机',
      cat: '物流',
      pwr: '0kW',
      spec: '10L液 / 100SL气 · 灌装/卸罐切换',
      desc: '将管道流体灌装为流体罐送上传送带，单机可随时切换卸罐模式将流体罐排回管道。',
    },
    {
      k: 'pipe',
      icon: '🧪',
      name: '低压管道',
      cat: '物流',
      pwr: '0kW',
      spec: `${PIPE_CAP_L}L · 耐压 ${LOW_MAX_BAR}bar`,
      desc: '输运低压液体或气体（气液互斥），支持管内水↔水蒸气零损渐进相变。',
    },
    {
      k: 'insulated_pipe',
      icon: '🧱',
      name: '隔热管道',
      cat: '物流',
      pwr: '0kW',
      spec: `${PIPE_CAP_L}L · 散热降为 1/18`,
      desc: '陶瓷保温夹套低压管道，大幅降低输送热损，适合长距离输运熔融金属与高温蒸汽。',
    },
    {
      k: 'hp_pipe',
      icon: '🟨',
      name: '高压管道',
      cat: '物流',
      pwr: '0kW',
      spec: `${PIPE_CAP_L}L · 耐压 ${HIGH_MAX_BAR}bar`,
      desc: '输运高压流体/气体（最高 80bar），不可直连低压管道。',
    },
    {
      k: 'valve',
      icon: '🎛️',
      name: '管道阀',
      cat: '物流',
      pwr: '0kW',
      spec: '开关 + 25%/50%/100% 节流',
      desc: '单向控流与节流阀门，可精准限制氧气流量以稳定触发限氧制 CO。',
    },
    {
      k: 'steam_trap',
      icon: '🚰',
      name: '疏水阀',
      cat: '物流',
      pwr: '0kW',
      spec: `${STEAM_TRAP_RATE_LS}L/s 自动疏水`,
      desc: '自动排出相邻管道中的冷凝液态水，彻底防止蒸汽管道液封堵塞。',
    },
    {
      k: 'bridge',
      icon: '🌉',
      name: '通用运输桥',
      cat: '物流',
      pwr: '0kW',
      spec: '十字立交 · 固/低压/高压通用',
      desc: '南北与东西双轴独立跨越，只要同一轴两端为同种传输方式（传送带、低压管或高压管）即自动直通，互不干扰。',
    },
    {
      k: 'tank',
      icon: '🛢️',
      name: '普通储罐',
      cat: '物流',
      pwr: '0kW',
      spec: `${TANK_CAP_L}L · 固${TANK_SOLID_CAP}格 · 耐压 ${LOW_MAX_BAR}bar`,
      desc: '大容量多相缓冲与反应罐：支持多种固/液/气共存与罐内反应，可开启「泄压」仅放气至常压(0bar)而不漏液。',
    },
    {
      k: 'hp_tank',
      icon: '🔋',
      name: '高压储罐',
      cat: '物流',
      pwr: '0kW',
      spec: `${TANK_CAP_L}L · 固${TANK_SOLID_CAP}格 · 耐压 ${HIGH_MAX_BAR}bar`,
      desc: '高压多相储罐与高压釜：支持多种固/液/气共存、高压反应与 CO₂/SO₂ 液化，可开启「泄压」仅放气至常压(0bar)。',
    },
    {
      k: 'tank_ext',
      icon: '🧱',
      name: '储罐扩展模块',
      cat: '物流(附属)',
      pwr: '0kW (无源)',
      spec: '扩容 / 承压 / 搅拌 3 模式',
      desc: '紧贴普通或高压储罐拼接，自动继承主罐压力等级，提供扩容(+2000L/+12固)、保温承压或搅拌加速(+35%反应速率)。',
    },
    {
      k: 'compressor',
      icon: '🗜️',
      name: '压缩机',
      cat: '物流',
      pwr: `-${formatPower(POWER_DEMAND.compressor)}`,
      spec: '低压→高压 · 绝热升温',
      desc: '将低压管网流体增压送入高压管网，压缩气体时遵循绝热压缩升温规律。',
    },
    {
      k: 'regulator',
      icon: '🌀',
      name: '减压阀',
      cat: '物流/电力',
      pwr: `最高 +${formatPower(REGULATOR_MAX_KW)}`,
      spec: '高压→低压 · 绝热降温',
      desc: '将高压流体降压送入低压管网，同时通过膨胀动能回收发电。',
    },
    {
      k: 'heat_pipe',
      icon: '🔥',
      name: '导热管',
      cat: '物流',
      pwr: '0kW',
      spec: '高效导热 · 不可运料 · 随距热损',
      desc: '专用高效导热管道，不运输固体或流体，不区分输入输出，所连机器接口固定为「导热」；热量始终由高温向低温传导，随距离有一定热量损失。',
    },
    {
      k: 'heat_exchanger',
      icon: '🌡️',
      name: '换热器',
      cat: '物流',
      pwr: '0kW',
      spec: '3态端口(导热通流/仅导热/关) · 气液换热',
      desc: '兼顾固体导热与低压气/液通流的双向换热核心，四面端口独立支持导热通流、仅导热或断开，内部流体与外界空气高速双向换热。',
    },
    {
      k: 'vent',
      icon: '💨',
      name: '排气口',
      cat: '物流',
      pwr: '0kW',
      spec: `${VENT_RATE_SLS}SL/s 排气`,
      desc: '将连通管道或反应腔气口的多余气体排入大气，防止系统憋压。',
    },
    {
      k: 'solar',
      icon: '☀️',
      name: '太阳能发电机',
      cat: '电力',
      pwr: `+${formatPower(SOLAR_OUTPUT)}`,
      spec: '持续稳定发电',
      desc: '零消耗基础电源，需经无线输电端或中继器并网。',
    },
    {
      k: 'cell',
      icon: '🔋',
      name: '电化学槽',
      cat: '电力',
      pwr: `最高 +${formatPower(CELL_MAX_KW)} / 充 -120kW`,
      spec: '4种涌现体系 · 电极12+12 · 液20L · 气1600SL',
      desc: '通用电化学反应外壳，按投入电极、电解液与气体自动涌现对应体系：Pb+PbO₂+H₂SO₄ 涌现可逆铅酸蓄电池(2.05V，+140/-120kW，自动调峰/强放/强充)；CH₃OH+O₂+酸/水(+载体) 涌现直接甲醇燃料电池(1.21V，+185kW)；H₂+O₂+酸/水(+载体) 涌现氢氧燃料电池(1.23V，+160kW)；Fe+Cu+H₂SO₄ 涌现铁-铜原电池(0.78V，+95kW并副产H₂)。前向箭头面排副产物，其余三面自由接传送带与管道。',
    },
    {
      k: 'turbine',
      icon: '🌀',
      name: '气轮发电机',
      cat: '电力',
      pwr: `最高 +${formatPower(TURBINE_MAX_KW)}`,
      spec: '气体 P≥0.4bar 或 T≥110°C',
      desc: '通入高压或高温气体，将气体压强动能与热焓转换为电能；纯水蒸气降温低于出口压力沸点时自动冷凝回水。',
    },
    {
      k: 'hydro_turbine',
      icon: '🌊',
      name: '水轮发电机',
      cat: '电力',
      pwr: `最高 +${formatPower(HYDRO_MAX_KW)}`,
      spec: '液态水 ΔP≥0.25bar',
      desc: '通入高压液态水，将水流压强动能转换为电能，前方可接低压管道回流或直排水域。',
    },
    {
      k: 'relay',
      icon: '📡',
      name: '无线中继器',
      cat: '电力',
      pwr: '0kW',
      spec: `联网半径 ${RELAY_RANGE} 格`,
      desc: '远距离桥接发电设施与无线输电端，不直接向生产机器供电。',
    },
    {
      k: 'terminal',
      icon: '⚡',
      name: '无线输电端',
      cat: '电力',
      pwr: '0kW',
      spec: `供电半径 ${TERMINAL_SUPPLY_RADIUS} 格`,
      desc: '圆形覆盖周边机器供电，并自动连接半径 6.5 格内的电力节点。',
    },
  ]

  for (const m of machineSpecs) {
    const cost = COSTS[m.k] ?? 0
    list.push({
      id: 'mc_' + m.k,
      category: 'machine',
      tag: `🏭 ${m.cat}`,
      title: `${m.icon} ${m.name}`,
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

  const listEl = document.getElementById('dynamicWikiList')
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
                  <div class="recipe-formula" style="font-weight:800;">${it.title}</div>
                  <div style="font-size:11px;color:#93a4c3;margin-top:2px;">${it.sub}</div>
                </div>
                <div class="recipe-val" style="color:${it.badgeColor};font-size:11px;white-space:nowrap;">${it.badge}</div>
              </div>
              ${isExp ? it.renderDetail() : ''}
            </div>
          `
    })
    .join('')

  listEl.querySelectorAll('.recipe-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.dataset.wid
      ui.expandedWikiId = ui.expandedWikiId === id ? null : id
      renderWikiTab()
    })
  })
}
