import { AMBIENT_TEMP } from '@/data/balance'
// Heat exchanger convective exchange rate with ambient air

export function formatPower(kw: number) {
  const v = Math.max(0, Number(kw) || 0)
  if (v >= 1000) {
    const mw = v / 1000
    return (
      (mw >= 10 ? mw.toFixed(1) : mw.toFixed(2)).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1') + 'MW'
    )
  }
  if (v > 0 && v < 1) return (v < 0.001 ? '<1' : Math.round(v * 1000)) + 'W'
  if (v < 10) return +v.toFixed(2) + 'kW'
  return Math.round(v) + 'kW'
}

export function formatTemp(tempC: number) {
  return Math.round(typeof tempC === 'number' ? tempC : AMBIENT_TEMP) + '°C'
}

export function tempColor(tempC: number) {
  const t = typeof tempC === 'number' ? tempC : AMBIENT_TEMP
  if (t >= 600) return '#f97316'
  if (t >= 150) return '#fbbf24'
  if (t >= 50) return '#fde047'
  return '#94a3b8'
}

// Collapse only the unit shared by both values. "50W" and "100W" share
// W, never the final digit 0. Mixed prefixes stay explicit.
export function powerSummary(totalSupply: number, totalDemand: number) {
  const supply = formatPower(totalSupply)
  const demand = formatPower(totalDemand)
  const unit = /[kM]?W$/
  const left = supply.match(unit)?.[0] === demand.match(unit)?.[0] ? supply.replace(unit, '') : supply
  return { supply, demand, caption: left + ' / ' + demand }
}
