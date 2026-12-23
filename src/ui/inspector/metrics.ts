import { game } from '@/app/session'
import { isBelt, isChamber, isContainer, isTankBuilding } from '@/buildings/guards'
import { storageItemKey } from '@/buildings/items'
import { isPowerFacility } from '@/buildings/kinds'
import type { Building, Snapshot } from '@/core/types/building'
import type { Amounts } from '@/core/types/material'
import { STORAGE_CAP, TURBINE_MAX_KW } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
type Metric = { label: string; color: string; unit: string } & (
  | { chart: 'line'; id: keyof Snapshot; source?: never }
  | { chart: 'bar'; id: string; source: 'comp' | 'turb_split' | 'power_net' }
  | { chart: 'pie'; id: string; source: 'comp' | 'storage_cap' | 'duty' }
)

function getBuildingCompositionSlices(b: Building) {
  const slices = []
  if (isChamber(b)) {
    const combined: Amounts = {}
    for (const [k, v] of Object.entries(b.gasesIn || {})) if (v > 0.1) combined[k] = (combined[k] || 0) + v
    for (const [k, v] of Object.entries(b.gasOutBuf || {})) if (v > 0.1) combined[k] = (combined[k] || 0) + v
    for (const [k, v] of Object.entries(combined)) {
      const fd = FLUIDS[k]
      slices.push({
        label: fd ? fd.name : k,
        value: +v.toFixed(1),
        unit: 'SL',
        color: fd ? fd.color : '#38bdf8',
      })
    }
  } else if (isContainer(b)) {
    const fm = b.fluids
    for (const [k, v] of Object.entries(fm)) {
      if (v <= 0.01) continue
      const fd = FLUIDS[k]
      const u = fd && fd.kind === 'gas' ? 'SL' : 'L'
      slices.push({
        label: fd ? fd.name : k,
        value: +(u === 'SL' ? v.toFixed(0) : v.toFixed(1)),
        unit: u,
        color: fd ? fd.color : '#38bdf8',
      })
    }
  } else if (b.type === 'caster') {
    for (const [k, v] of Object.entries(b.inFluids || {})) {
      if (v <= 0.01) continue
      const fd = FLUIDS[k]
      slices.push({
        label: fd ? fd.name : k,
        value: +v.toFixed(2),
        unit: 'L',
        color: fd ? fd.color : '#f97316',
      })
    }
  } else if (b.type === 'storage') {
    const counts: Amounts = {}
    for (const it of b.items || []) {
      const k = storageItemKey(it)
      counts[k] = (counts[k] || 0) + 1
    }
    for (const [k, v] of Object.entries(counts)) {
      const id = ITEMS[k]
      slices.push({ label: id ? id.name : k, value: v, unit: '件', color: id ? id.color : '#94a3b8' })
    }
  }
  slices.sort((a, c) => c.value - a.value)
  return slices
}

// Each metric declares its natural chart type:
// 'line' = continuous time-series trend | 'bar' = multi-item comparison | 'pie' = composition / share breakdown
export function getStatsMetricsForBuilding(b: Building): [Metric, ...Metric[]] {
  if (isChamber(b)) {
    return [
      { id: 't', label: '温度', unit: '°C', color: '#fb923c', chart: 'line' },
      { id: 'p', label: '气压', unit: 'bar', color: '#38bdf8', chart: 'line' },
      { id: 'gas', label: '腔内气量', unit: 'SL', color: '#a78bfa', chart: 'line' },
      { id: 'gas_bar', label: '气体对比', unit: 'SL', color: '#38bdf8', chart: 'bar', source: 'comp' },
      { id: 'gas_pie', label: '气体占比', unit: 'SL', color: '#22d3ee', chart: 'pie', source: 'comp' },
    ]
  }
  if (isTankBuilding(b)) {
    return [
      { id: 't', label: '温度', unit: '°C', color: '#fb923c', chart: 'line' },
      { id: 'p', label: '压力', unit: 'bar', color: '#38bdf8', chart: 'line' },
      { id: 'vol', label: '液位', unit: 'L', color: '#60a5fa', chart: 'line' },
      { id: 'med_bar', label: '介质对比', unit: '', color: '#38bdf8', chart: 'bar', source: 'comp' },
      { id: 'med_pie', label: '介质占比', unit: '', color: '#22d3ee', chart: 'pie', source: 'comp' },
    ]
  }
  if (isContainer(b)) {
    return [
      { id: 't', label: '温度', unit: '°C', color: '#fb923c', chart: 'line' },
      { id: 'p', label: '压力', unit: 'bar', color: '#38bdf8', chart: 'line' },
      { id: 'flow', label: '流速', unit: '/s', color: '#34d399', chart: 'line' },
      { id: 'med_pie', label: '介质占比', unit: '', color: '#22d3ee', chart: 'pie', source: 'comp' },
    ]
  }
  if (b.type === 'membrane')
    return [
      { id: 'flow', label: '渗透流量', unit: 'SL/s', color: '#67e8d7', chart: 'line' },
      { id: 'p', label: '渗透侧背压', unit: 'bar', color: '#38bdf8', chart: 'line' },
      { id: 'work_pie', label: '通流占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  if (b.type === 'compressor' || b.type === 'regulator') {
    const metrics: [Metric, ...Metric[]] = [
      {
        id: 'flow',
        label: '通过流量',
        unit: b.stream?.kind === 'liquid' ? 'L/s' : 'SL/s',
        color: '#34d399',
        chart: 'line',
      },
      { id: 't', label: '出口温度', unit: '°C', color: '#fb923c', chart: 'line' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
    if (b.type === 'compressor')
      metrics.push({ id: 'kw', label: '用电功率', unit: 'kW', color: '#facc15', chart: 'line' })
    if (b.type === 'regulator' && b.legacy)
      metrics.push({ id: 'kw', label: '回收功率', unit: 'kW', color: '#facc15', chart: 'line' })
    return metrics
  }
  if (b.type === 'heat_exchanger' && b.isolated)
    return [
      { id: 'kw', label: '隔壁换热', unit: 'kW', color: '#f97316', chart: 'line' },
      { id: 'work_pie', label: '通流占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  if (b.type === 'turbine') {
    return [
      { id: 'kw', label: '发电功率', unit: 'kW', color: '#facc15', chart: 'line' },
      { id: 't', label: '进气温度', unit: '°C', color: '#fb923c', chart: 'line' },
      { id: 'p', label: '进气压力', unit: 'bar', color: '#38bdf8', chart: 'line' },
      { id: 'turb_bar', label: '做功对比', unit: 'kW', color: '#facc15', chart: 'bar', source: 'turb_split' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  }
  if (b.type === 'hydro_turbine') {
    return [
      { id: 'kw', label: '发电功率', unit: 'kW', color: '#facc15', chart: 'line' },
      { id: 'p', label: '进水压力', unit: 'bar', color: '#38bdf8', chart: 'line' },
      { id: 'flow', label: '水流速率', unit: 'L/s', color: '#60a5fa', chart: 'line' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  }
  if (b.type === 'heat_exchanger' || b.type === 'heat_pipe') {
    return [
      {
        id: 'kw',
        label: b.type === 'heat_pipe' ? '导热功率' : '换热量',
        unit: 'kW',
        color: '#f97316',
        chart: 'line',
      },
      { id: 't', label: '温度', unit: '°C', color: '#fbbf24', chart: 'line' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  }
  if (b.type === 'caster') {
    return [
      { id: 't', label: '熔液温度', unit: '°C', color: '#fb923c', chart: 'line' },
      { id: 'vol', label: '熔液存量', unit: 'L', color: '#f59e0b', chart: 'line' },
      { id: 'melt_pie', label: '熔液配比', unit: 'L', color: '#22d3ee', chart: 'pie', source: 'comp' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  }
  if (b.type === 'storage') {
    return [
      { id: 'vol', label: '库存变化', unit: '件', color: '#38bdf8', chart: 'line' },
      { id: 'inv_bar', label: '物品对比', unit: '件', color: '#a78bfa', chart: 'bar', source: 'comp' },
      { id: 'inv_pie', label: '库存占比', unit: '件', color: '#22d3ee', chart: 'pie', source: 'storage_cap' },
    ]
  }
  if (b.type === 'steam_trap') {
    return [
      { id: 'flow', label: '疏水速率', unit: 'L/s', color: '#38bdf8', chart: 'line' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  }
  if (b.type === 'intake') {
    return [
      { id: 'flow', label: '进风量', unit: 'SL/s', color: '#38bdf8', chart: 'line' },
      { id: 'rpm', label: '转速', unit: 'RPM', color: '#a78bfa', chart: 'line' },
      { id: 'eff', label: '运转效率', unit: '%', color: '#4ade80', chart: 'line' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  }
  if (b.type === 'vent') {
    return [
      { id: 'flow', label: '排气速率', unit: 'SL/s', color: '#94a3b8', chart: 'line' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  }
  if (b.type === 'cell' || b.type === 'coal_gen' || b.type === 'electrolyzer') {
    const metrics: [Metric, ...Metric[]] = [
      { id: 'kw', label: '净电功率', unit: 'kW', color: '#facc15', chart: 'line' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
    if (b.type !== 'electrolyzer')
      metrics.push(
        { id: 't', label: '机体温度', unit: '°C', color: '#fb923c', chart: 'line' },
        { id: 'net_bar', label: '电网供需', unit: 'kW', color: '#4ade80', chart: 'bar', source: 'power_net' },
      )
    return metrics
  }
  if (isPowerFacility(b.type, b.legacy)) {
    if (b.type === 'solar') {
      return [
        { id: 'kw', label: '发电功率', unit: 'kW', color: '#facc15', chart: 'line' },
        { id: 'net_bar', label: '电网供需', unit: 'kW', color: '#4ade80', chart: 'bar', source: 'power_net' },
        { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
      ]
    }
    return [
      { id: 'net_bar', label: '供需对比', unit: 'kW', color: '#4ade80', chart: 'bar', source: 'power_net' },
      { id: 'kw', label: '供电趋势', unit: 'kW', color: '#4ade80', chart: 'line' },
      { id: 'eff', label: '负载趋势', unit: '%', color: '#38bdf8', chart: 'line' },
    ]
  }
  if (isBelt(b) || b.type === 'splitter') {
    return [
      { id: 'eff', label: '输送效率', unit: '%', color: '#4ade80', chart: 'line' },
      { id: 't', label: '物品温度', unit: '°C', color: '#fb923c', chart: 'line' },
      { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
    ]
  }
  return [
    { id: 'eff', label: '运转效率', unit: '%', color: '#4ade80', chart: 'line' },
    { id: 'work_pie', label: '运行占比', unit: 's', color: '#4ade80', chart: 'pie', source: 'duty' },
  ]
}

export function getComparisonBarsForMetric(metric: Metric, b: Building) {
  if (metric.source === 'comp') {
    return getBuildingCompositionSlices(b)
  }
  if (metric.source === 'turb_split' && b.type === 'turbine') {
    const th = Math.max(0, +(b.lastThermalKW || 0).toFixed(1))
    const pr = Math.max(0, +(b.lastPressKW || 0).toFixed(1))
    const cur = Math.round(b.genKW || 0)
    return [
      { label: '温差做功', value: th, unit: 'kW', color: '#fb923c' },
      { label: '压差做功', value: pr, unit: 'kW', color: '#38bdf8' },
      { label: '实际输出', value: cur, unit: 'kW', color: '#facc15' },
      { label: '额定上限', value: TURBINE_MAX_KW, unit: 'kW', color: '#475569' },
    ]
  }
  if (metric.source === 'power_net') {
    const net = b.netId >= 0 ? game.world.powerState.networks[b.netId] : null
    const sup = net ? Math.round(net.supply) : 0
    const dem = net ? Math.round(net.demand) : 0
    const spare = Math.max(0, sup - dem)
    const deficit = Math.max(0, dem - sup)
    const arr = [
      { label: '总供电', value: sup, unit: 'kW', color: '#4ade80' },
      { label: '总需求', value: dem, unit: 'kW', color: '#fb923c' },
    ]
    if (deficit > 0) arr.push({ label: '缺口', value: deficit, unit: 'kW', color: '#f87171' })
    else arr.push({ label: '富余', value: spare, unit: 'kW', color: '#38bdf8' })
    return arr
  }
  return []
}

export function getPieSlicesForMetric(metric: Metric, b: Building, hist: Snapshot[]) {
  if (metric.source === 'comp') {
    return { slices: getBuildingCompositionSlices(b), unit: metric.unit, sub: '总计' }
  }
  if (metric.source === 'storage_cap' && b.type === 'storage') {
    const slices = getBuildingCompositionSlices(b)
    const used = (b.items || []).length
    const free = Math.max(0, STORAGE_CAP - used)
    if (free > 0) slices.push({ label: '剩余空位', value: free, unit: '件', color: '#334155' })
    return { slices, unit: '件', sub: `${used}/${STORAGE_CAP}` }
  }
  if (metric.source === 'duty') {
    let workS = 0,
      idleS = 0
    for (const h of hist) {
      if (h.work) workS++
      else idleS++
    }
    const slices = []
    if (workS > 0) slices.push({ label: '运行中', value: workS, unit: 's', color: '#4ade80' })
    if (idleS > 0) slices.push({ label: '待机/停机', value: idleS, unit: 's', color: '#475569' })
    const pct = hist.length > 0 ? Math.round((workS / hist.length) * 100) : 0
    return { slices, unit: 's', centerOverride: `${pct}%`, sub: '运行率' }
  }
  return { slices: [], unit: '', sub: '' }
}
