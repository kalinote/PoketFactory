import { getTankStats } from '@/buildings/tanks'
import { requiredAt } from '@/core/collections'
import type { Amounts } from '@/core/types/material'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { getFluidTotal, getTankVerticalLayers } from '@/simulation/fluid/properties'

import type { Tank } from '@/core/types/building'
function getLayerDisplayColor(lyr: ReturnType<typeof getTankVerticalLayers>[number]) {
  if (lyr.isMix) {
    const keys = Object.keys(lyr.map || {})
    const first = keys[0]
    return (first && FLUIDS[first]?.color) || '#a78bfa'
  }
  return FLUIDS[lyr.id]?.color || '#38bdf8'
}

export function getTankBands(b: Tank, obsSt: ReturnType<typeof getTankStats>, topY: number, botY: number) {
  const obsCapL = obsSt.capL
  const tankH = botY - topY
  const outSolids = b.outputQueue
  const solids = [...b.solids, ...outSolids]
  const sCnt = solids.length
  const frozenL = getFluidTotal(b.frozen ?? {})
  const topP = b.gasPress
  const botP = b.pressure
  // 2. Build visual bands from density-sorted layers + settled solids at bottom
  const rawLayers = getTankVerticalLayers(b) // index 0 = top (lowest rho), last = bottom (highest rho)
  const liqLike = rawLayers.filter((l) => l.pipeKind === 'liquid')
  const gasLike = rawLayers.filter((l) => l.pipeKind === 'gas')

  const bedH = sCnt > 0 ? Math.min(tankH * 0.16, 12 + sCnt * 1.3) : 0
  const iceH =
    frozenL > 0
      ? Math.min(
          tankH - bedH - (liqLike.length ? 16 : 0) - (gasLike.length ? 12 : 0),
          Math.max(14, (tankH * frozenL) / obsCapL),
        )
      : 0
  const solidH = bedH + iceH
  const availH = tankH - solidH
  const totalLiqLikeVol = liqLike.reduce((s, l) => s + l.total, 0)
  const liqColH =
    liqLike.length > 0
      ? Math.min(availH - (gasLike.length ? 12 : 0), Math.max(16, (totalLiqLikeVol / obsCapL) * tankH))
      : 0
  const liqTopY = botY - solidH - liqColH
  const headH = Math.max(0, liqTopY - topY)

  // Compute visual bands (stored top -> bottom for clean non-crossing leader lines!)
  const bands = []

  // 2a. Gas headspace bands (top -> bottom, filling headspace proportional to SL share)
  if (gasLike.length > 0 && headH > 4) {
    const gasSum = gasLike.reduce((s, l) => s + l.total, 0)
    let curY = topY
    for (const [i, g] of gasLike.entries()) {
      const share = gasSum > 0 ? g.total / gasSum : 1 / gasLike.length
      const bh = i === gasLike.length - 1 ? Math.max(6, liqTopY - curY) : Math.max(8, headH * share)
      const y1 = Math.min(liqTopY, curY + bh)
      bands.push({
        y0: curY,
        y1,
        midY: (curY + y1) / 2,
        isGas: true,
        isMix: g.isMix,
        color: getLayerDisplayColor(g),
        name: g.isMix ? `${g.label} (气)` : `${FLUIDS[g.id]?.name || g.label} (${g.label})`,
        shortName: g.label,
        amountText: `${g.total.toFixed(0)} SL (${(share * 100).toFixed(1)}%)`,
        pressText: `气压：${topP.toFixed(2)} bar · ρ=${(g.density * 1000).toFixed(2)}g/L`,
        density: g.density,
      })
      curY = y1
    }
  }

  // 2b. Liquid & liquefied bands (top -> bottom, cumulative hydrostatic bottom pressure!)
  let cumP = topP
  if (liqLike.length > 0 && liqColH > 2) {
    let curY = liqTopY
    for (const [i, l] of liqLike.entries()) {
      const effL = l.total
      const shareOfCol = totalLiqLikeVol > 0 ? effL / totalLiqLikeVol : 1 / liqLike.length
      const bh =
        i === liqLike.length - 1 ? Math.max(6, botY - solidH - curY) : Math.max(10, liqColH * shareOfCol)
      const y1 = Math.min(botY - solidH, curY + bh)
      const layerHead = (effL / obsCapL) * 2.2 * Math.max(0.5, l.density)
      cumP = Math.min(obsSt.maxBar, cumP + layerHead)
      const pctOfTank = (effL / obsCapL) * 100
      bands.push({
        y0: curY,
        y1,
        midY: (curY + y1) / 2,
        isGas: false,
        isLiquid: true,
        color: getLayerDisplayColor(l),
        name: l.isMix
          ? Object.keys(l.map)
              .map((key) => FLUIDS[key]?.formula)
              .join(' + ')
          : `${FLUIDS[l.id]?.name || l.label} (${FLUIDS[l.id]?.formula || ''})`,
        shortName: l.label,
        amountText: `${+l.total.toFixed(3)} L (${pctOfTank.toFixed(1)}%)`,
        pressText: `压力(底部)：${cumP.toFixed(2)} bar`,
        density: l.density,
      })
      curY = y1
    }
  }

  if (iceH > 0) {
    const labels = Object.entries(b.frozen ?? {}).map(
      ([key, amount]) =>
        (key === 'water' ? '冰' : (FLUIDS[key]?.name ?? key).replace(/^液态/, '')) +
        ' ' +
        +amount.toFixed(3) +
        'L',
    )
    bands.push({
      y0: botY - solidH,
      y1: botY - bedH,
      midY: botY - bedH - iceH / 2,
      isFrozen: true,
      color: '#a5f3fc',
      name: '凝固层',
      shortName: '凝固层',
      amountText: labels.join(' + '),
      pressText: '按液态体积计 · 加热可熔化',
      density: 1,
    })
  }
  // 2c. Settled solids layer at bottom
  if (sCnt > 0 && solidH > 0) {
    const sCounts: Amounts = {}
    for (const s of solids) sCounts[s.type] = (sCounts[s.type] || 0) + 1
    const topSolidKey = requiredAt(
      Object.entries(sCounts).sort((a, c) => c[1] - a[1]),
      0,
    )[0]
    const sLabel = Object.entries(sCounts)
      .map(([k, c]) => `${ITEMS[k]?.name || k}×${c}`)
      .join(' ')
    bands.push({
      y0: botY - bedH,
      y1: botY,
      midY: botY - bedH / 2,
      isSolid: true,
      color: ITEMS[topSolidKey]?.color || '#94a3b8',
      name: `固体沉积`,
      shortName: '固体',
      amountText:
        outSolids.length > 0
          ? `${sLabel} (含${outSolids.length}产物)`
          : `${sLabel} (${sCnt}/${obsSt.solidCap})`,
      pressText: `压力(底部)：${botP.toFixed(2)} bar`,
      density: 5.0,
    })
  }

  return { bands, solids }
}
