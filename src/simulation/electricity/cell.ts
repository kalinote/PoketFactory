import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { isTankPortFluidAllowed } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import { AMBIENT_TEMP, DX, DY } from '@/data/balance'
import { ELECTROCHEM_SYSTEMS } from '@/data/reactions'
import { hasPerk } from '@/progression/contracts'
import { coolAndEmitEnvHeat } from '@/simulation/environment/temperature'
import { ensureFluidsMap, getFluidTotal, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function stepCell(game: GameState, x: number, y: number, b: Building<'cell'>, dt: number) {
  let regulatorPowerChanged = false
  const prevKW = Math.round(b.genKW || 0)
  const prevChKW = Math.round(b.chargeKW || 0)
  if (!Array.isArray(b.anode)) b.anode = []
  if (!Array.isArray(b.cathode)) b.cathode = []
  if (!b.electrolyte) b.electrolyte = {}
  if (!b.gasIn) b.gasIn = {}
  if (!b.gasOutBuf) b.gasOutBuf = {}
  if (!b.liqOutBuf) b.liqOutBuf = {}

  for (const d of DIRECTIONS) {
    if (d === b.dir || isPortClosed(b, d)) continue
    const res = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!res) continue
    const src = res.b
    if (!src || !isContainer(src)) continue
    const sTot = syncLegacyFluidFields(src)
    if (sTot <= 0.01) continue
    const fMap = ensureFluidsMap(src)
    const srcOutDir = (d + 2) % 4
    const elRoom = Math.max(0, 20.0 - getFluidTotal(b.electrolyte))
    if (elRoom > 0.02) {
      for (const lk of ['h2so4', 'water', 'ch3oh']) {
        if (
          (fMap[lk] || 0) > 0.01 &&
          isTankPortFluidAllowed(game, res.x, res.y, src, res.portObj, srcOutDir, lk)
        ) {
          const take = Math.min(fMap[lk] ?? 0, elRoom, 4.0 * dt)
          if (take > 1e-4) {
            fMap[lk] = (fMap[lk] ?? 0) - take
            if ((fMap[lk] ?? 0) < 0.005) delete fMap[lk]
            b.electrolyte[lk] = (b.electrolyte[lk] || 0) + take
            syncLegacyFluidFields(src)
          }
        }
      }
    }
    for (const gk of ['h2', 'o2']) {
      if (
        (fMap[gk] || 0) > 0.1 &&
        isTankPortFluidAllowed(game, res.x, res.y, src, res.portObj, srcOutDir, gk)
      ) {
        const gRoom = Math.max(0, 1600 - (b.gasIn[gk] || 0))
        const take = Math.min(fMap[gk] ?? 0, gRoom, 650 * dt)
        if (take > 1e-3) {
          fMap[gk] = (fMap[gk] ?? 0) - take
          if ((fMap[gk] ?? 0) < 0.005) delete fMap[gk]
          b.gasIn[gk] = (b.gasIn[gk] || 0) + take
          syncLegacyFluidFields(src)
        }
      }
    }
  }

  const ox = x + DX[b.dir],
    oy = y + DY[b.dir]
  const gOutTot = getFluidTotal(b.gasOutBuf)
  if (gOutTot > 0.05) {
    const dst = inBounds(ox, oy) ? getBuildingAt(game, ox, oy) : null
    const want = Math.min(gOutTot, 600 * dt)
    let sent: number
    if (!dst) {
      sent = want
    } else {
      sent = pushFluidToTarget(game, ox, oy, b.dir, b.gasOutBuf, want, b.temp ?? AMBIENT_TEMP, 'low', 1.2)
    }
    if (sent > 1e-4) {
      const frac = Math.min(1, sent / gOutTot)
      for (const [k, amount] of Object.entries(b.gasOutBuf)) {
        const left = amount - amount * frac
        if (left < 0.005) delete b.gasOutBuf[k]
        else b.gasOutBuf[k] = left
      }
    }
  }
  const lOutTot = getFluidTotal(b.liqOutBuf)
  if (lOutTot > 0.01 && inBounds(ox, oy)) {
    const want = Math.min(lOutTot, 4.0 * dt)
    const sent = pushFluidToTarget(game, ox, oy, b.dir, b.liqOutBuf, want, b.temp ?? AMBIENT_TEMP, 'low', 0.8)
    if (sent > 1e-5) {
      const frac = Math.min(1, sent / lOutTot)
      for (const [k, amount] of Object.entries(b.liqOutBuf)) {
        const left = amount - amount * frac
        if (left < 0.002) delete b.liqOutBuf[k]
        else b.liqOutBuf[k] = left
      }
    }
  }

  b.temp = coolAndEmitEnvHeat(game, x, y, b.temp ?? AMBIENT_TEMP, dt, 0.035, 0.22)
  const tNow = b.temp ?? AMBIENT_TEMP
  const tempEff =
    tNow < 15
      ? Math.max(0.55, 0.55 + ((tNow + 20) / 35) * 0.45)
      : tNow > 105
        ? Math.max(0.7, 1.0 - (tNow - 105) * 0.004)
        : 1.0

  let working = false
  let newKW = 0
  let newChargeKW = 0
  let sysId = null
  let tag = '等待电极与电解液'

  const hasCarrier = b.anode.length > 0 || b.cathode.length > 0
  const h2Avail = b.gasIn.h2 || 0
  const o2Avail = b.gasIn.o2 || 0
  const acidAvail = b.electrolyte.h2so4 || 0
  const waterAvail = b.electrolyte.water || 0
  const ch3ohAvail = b.electrolyte.ch3oh || 0
  const cellPerkMult = hasPerk(game, 'electrochem_catalyst') ? 1.25 : 1.0
  const hasFeAnode = b.anode.some((s) => s.type === 'iron_ingot')
  const hasCuCathode = b.cathode.some((s) => s.type === 'copper_ingot')
  const pbAnodeCnt = b.anode.filter((s) => s.type === 'lead_ingot').length
  const pbo2CathodeCnt = b.cathode.filter((s) => s.type === 'pbo2').length
  const pbso4AnodeCnt = b.anode.filter((s) => s.type === 'pbso4').length
  const pbso4CathodeCnt = b.cathode.filter((s) => s.type === 'pbso4').length
  const chargedPbPairs = Math.min(pbAnodeCnt, pbo2CathodeCnt)
  const dischargedPbPairs = Math.min(pbso4AnodeCnt, pbso4CathodeCnt)
  const totalPbPairs = chargedPbPairs + dischargedPbPairs
  const isLeadAcid = totalPbPairs > 0 && (acidAvail >= 0.05 || waterAvail >= 0.05)

  if (hasCarrier && h2Avail >= 2.0 && o2Avail >= 1.0 && (acidAvail >= 0.3 || waterAvail >= 0.3)) {
    const liqBlocked = getFluidTotal(b.liqOutBuf) >= 12.0
    if (liqBlocked) {
      tag = '副产水出口已满'
    } else {
      const useAcid = acidAvail >= 0.3
      const h2Rate = 260 * dt
      const o2Rate = 130 * dt
      const scale = Math.min(1, h2Avail / Math.max(1e-4, h2Rate), o2Avail / Math.max(1e-4, o2Rate))
      const usedH2 = h2Rate * scale
      const usedO2 = o2Rate * scale
      b.gasIn.h2 = Math.max(0, h2Avail - usedH2)
      b.gasIn.o2 = Math.max(0, o2Avail - usedO2)
      if (b.gasIn.h2 < 0.01) delete b.gasIn.h2
      if (b.gasIn.o2 < 0.01) delete b.gasIn.o2
      const prodWaterL = usedH2 * 0.000736
      b.liqOutBuf.water = (b.liqOutBuf.water || 0) + prodWaterL
      const baseKW = (useAcid ? 160 : 105) * cellPerkMult
      newKW = Math.max(2, Math.round(baseKW * scale * tempEff))
      b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 2.4 * scale * dt)
      sysId = 'h2_o2_fuel_cell'
      working = true
      tag = tNow > 105 ? `燃料电池(过热) +${newKW}kW` : `氢氧燃料发电 +${newKW}kW`
    }
  } else if (hasCarrier && ch3ohAvail >= 0.04 && o2Avail >= 1.5 && (acidAvail >= 0.2 || waterAvail >= 0.2)) {
    const liqBlocked = getFluidTotal(b.liqOutBuf) >= 12.0
    const gasBlocked = getFluidTotal(b.gasOutBuf) >= 1200
    if (liqBlocked || gasBlocked) {
      tag = liqBlocked ? '副产水出口已满' : '副产CO₂出口堵塞'
    } else {
      const useAcid = acidAvail >= 0.2
      const methRate = 0.22 * dt
      const o2Rate = 180 * dt
      const scale = Math.min(1, ch3ohAvail / Math.max(1e-5, methRate), o2Avail / Math.max(1e-4, o2Rate))
      const usedMeth = methRate * scale
      const usedO2 = o2Rate * scale
      b.electrolyte.ch3oh = Math.max(0, ch3ohAvail - usedMeth)
      if (b.electrolyte.ch3oh < 0.005) delete b.electrolyte.ch3oh
      b.gasIn.o2 = Math.max(0, o2Avail - usedO2)
      if (b.gasIn.o2 < 0.01) delete b.gasIn.o2
      b.gasOutBuf.co2 = (b.gasOutBuf.co2 || 0) + usedO2 * 0.667
      b.liqOutBuf.water = (b.liqOutBuf.water || 0) + usedMeth * 0.89
      const baseKW = (useAcid ? 185 : 130) * cellPerkMult
      newKW = Math.max(2, Math.round(baseKW * scale * tempEff))
      b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 3.0 * scale * dt)
      sysId = 'dmfc_methanol'
      working = true
      tag = tNow > 105 ? `甲醇电池(过热) +${newKW}kW` : `甲醇燃料发电 +${newKW}kW`
    }
  } else if (isLeadAcid) {
    sysId = 'lead_acid_battery'
    const mode = b.cellMode || 'auto'
    const net = b.netId >= 0 ? game.world.powerState.networks[b.netId] : null
    const gridDeficit = net ? Math.max(0, (net.baseDemand || 0) - (net.baseSupply || 0)) : 0
    const gridSurplus = net ? Math.max(0, (net.baseSupply || 0) - (net.baseDemand || 0)) : 0
    const batShare = Math.max(1, net ? net.batteryCount || 1 : 1)
    const canDischarge = chargedPbPairs > 0 && acidAvail >= 0.05
    const canCharge = dischargedPbPairs > 0 && waterAvail >= 0.05
    const wantDischarge = mode === 'discharge' || (mode === 'auto' && gridDeficit > 1)
    const wantCharge = mode === 'charge' || (mode === 'auto' && gridSurplus > 5 && gridDeficit <= 1)

    if (wantDischarge && canDischarge) {
      const maxOut = 140 * cellPerkMult * tempEff
      const reqKW = mode === 'discharge' ? maxOut : Math.min(maxOut, Math.max(5, gridDeficit / batShare))
      const loadFrac = Math.min(1, reqKW / 140)
      const rxnStep = (dt / 18.0) * loadFrac
      const acidNeed = 1.2 * rxnStep
      const scale = Math.min(1, acidAvail / Math.max(1e-6, acidNeed))
      const usedAcid = acidNeed * scale
      b.electrolyte.h2so4 = Math.max(0, acidAvail - usedAcid)
      if (b.electrolyte.h2so4 < 0.005) delete b.electrolyte.h2so4
      b.electrolyte.water = (b.electrolyte.water || 0) + 0.8 * rxnStep * scale
      b.pbRxnProg = (b.pbRxnProg || 0) + rxnStep * scale
      b.pbChargeProg = Math.max(0, (b.pbChargeProg || 0) - rxnStep * scale)
      while (b.pbRxnProg >= 1.0) {
        const anIdx = b.anode.findIndex((s) => s.type === 'lead_ingot')
        const caIdx = b.cathode.findIndex((s) => s.type === 'pbo2')
        if (anIdx >= 0 && caIdx >= 0) {
          b.anode[anIdx] = { type: 'pbso4', temp: b.temp ?? AMBIENT_TEMP }
          b.cathode[caIdx] = { type: 'pbso4', temp: b.temp ?? AMBIENT_TEMP }
          b.pbRxnProg -= 1.0
        } else {
          b.pbRxnProg = 0
          break
        }
      }
      newKW = Math.max(2, Math.round(reqKW * scale))
      b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 2.0 * loadFrac * scale * dt)
      working = true
      tag = `铅酸放电 +${newKW}kW`
    } else if (wantCharge && canCharge && net && (net.baseSupply || 0) > 0) {
      const maxCh = Math.round(120 * cellPerkMult)
      const availCh =
        mode === 'charge'
          ? maxCh * Math.max(0.2, net.ratio || 1)
          : Math.min(maxCh, (gridSurplus * 0.9) / batShare)
      if (availCh >= 2) {
        const chFrac = Math.min(1, availCh / maxCh)
        const chStep = (dt / 21.0) * chFrac
        const waterNeed = 0.8 * chStep
        const scale = Math.min(1, waterAvail / Math.max(1e-6, waterNeed))
        b.electrolyte.water = Math.max(0, waterAvail - waterNeed * scale)
        if (b.electrolyte.water < 0.005) delete b.electrolyte.water
        b.electrolyte.h2so4 = (b.electrolyte.h2so4 || 0) + 1.2 * chStep * scale
        b.pbChargeProg = (b.pbChargeProg || 0) + chStep * scale
        b.pbRxnProg = Math.max(0, (b.pbRxnProg || 0) - chStep * scale)
        while (b.pbChargeProg >= 1.0) {
          const anIdx = b.anode.findIndex((s) => s.type === 'pbso4')
          const caIdx = b.cathode.findIndex((s) => s.type === 'pbso4')
          if (anIdx >= 0 && caIdx >= 0) {
            b.anode[anIdx] = { type: 'lead_ingot', temp: b.temp ?? AMBIENT_TEMP }
            b.cathode[caIdx] = { type: 'pbo2', temp: b.temp ?? AMBIENT_TEMP }
            b.pbChargeProg -= 1.0
          } else {
            b.pbChargeProg = 0
            break
          }
        }
        newChargeKW = Math.max(2, Math.round(availCh * scale))
        b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 2.6 * chFrac * scale * dt)
        working = true
        tag = `铅酸充电 -${newChargeKW}kW`
      } else {
        tag = '铅酸待机(盈余不足)'
      }
    } else if (!canDischarge && dischargedPbPairs > 0) {
      tag = waterAvail < 0.05 ? '已放空(缺水无法充电)' : '已放空(等待余电充电)'
    } else if (!canCharge && chargedPbPairs > 0) {
      tag = mode === 'auto' ? '铅酸满电待机(调峰)' : '已充满'
    } else {
      tag = '铅酸蓄电池待机'
    }
    const remCharged = Math.min(
      b.anode.filter((s) => s.type === 'lead_ingot').length,
      b.cathode.filter((s) => s.type === 'pbo2').length,
    )
    const remDischarged = Math.min(
      b.anode.filter((s) => s.type === 'pbso4').length,
      b.cathode.filter((s) => s.type === 'pbso4').length,
    )
    const remTot = remCharged + remDischarged
    b.socPct =
      remTot > 0
        ? Math.max(
            0,
            Math.min(
              100,
              Math.round(((remCharged - (b.pbRxnProg || 0) + (b.pbChargeProg || 0)) / remTot) * 100),
            ),
          )
        : 0
  } else if (hasFeAnode && hasCuCathode && acidAvail >= 0.1) {
    const gasBlocked = getFluidTotal(b.gasOutBuf) >= 1200
    if (gasBlocked) {
      tag = '副产氢气口堵塞'
    } else {
      const acidRate = 0.18 * dt
      const scale = Math.min(1, acidAvail / Math.max(1e-5, acidRate))
      const usedAcid = acidRate * scale
      b.electrolyte.h2so4 = Math.max(0, acidAvail - usedAcid)
      if (b.electrolyte.h2so4 < 0.005) delete b.electrolyte.h2so4
      b.ironConsFrac = (b.ironConsFrac || 0) + (dt * scale) / 14.0
      if (b.ironConsFrac >= 1.0) {
        const feIdx = b.anode.findIndex((s) => s.type === 'iron_ingot')
        if (feIdx >= 0) b.anode.splice(feIdx, 1)
        b.ironConsFrac -= 1.0
      }
      b.gasOutBuf.h2 = (b.gasOutBuf.h2 || 0) + 180 * scale * dt
      newKW = Math.max(2, Math.round(95 * cellPerkMult * scale * tempEff))
      b.temp = Math.min(140, (b.temp ?? AMBIENT_TEMP) + 3.8 * scale * dt)
      sysId = 'fe_cu_voltaic'
      working = true
      tag = tNow > 105 ? `原电池(过热) +${newKW}kW` : `铁铜原电池 +${newKW}kW`
    }
  } else if (!hasCarrier && ((h2Avail >= 2.0 && o2Avail >= 1.0) || (ch3ohAvail >= 0.04 && o2Avail >= 1.5))) {
    tag = '缺少电极载体(任一金属锭/煤)'
  } else if (pbAnodeCnt > 0 && pbo2CathodeCnt === 0) {
    tag = '缺少正极(二氧化铅 PbO₂)'
  } else if (pbAnodeCnt === 0 && pbo2CathodeCnt > 0) {
    tag = '缺少负极(铅锭 Pb)'
  } else if (hasFeAnode && !hasCuCathode) {
    tag = '缺少正极(铜锭)'
  } else if (!hasFeAnode && hasCuCathode && acidAvail >= 0.1) {
    tag = '缺少负极(铁锭)或H₂/O₂'
  } else if (
    (hasFeAnode && hasCuCathode && acidAvail < 0.1) ||
    (pbAnodeCnt > 0 && pbo2CathodeCnt > 0 && acidAvail < 0.05 && waterAvail < 0.05) ||
    (hasCarrier &&
      ((h2Avail >= 2.0 && o2Avail >= 1.0 && acidAvail < 0.3 && waterAvail < 0.3) ||
        (ch3ohAvail >= 0.04 && o2Avail >= 1.5 && acidAvail < 0.2 && waterAvail < 0.2)))
  ) {
    tag = '缺少电解液(硫酸/水)'
  }

  b.activeSystemId = sysId
  b.voltageV = sysId ? (ELECTROCHEM_SYSTEMS[sysId]?.voltageV ?? 0) : 0
  if (sysId !== 'lead_acid_battery') b.socPct = 0
  const curSmoothC = typeof b.smoothKW === 'number' ? b.smoothKW : prevKW
  const alphaC = newKW >= curSmoothC ? Math.min(1, 6.0 * dt) : Math.min(1, 2.5 * dt)
  b.smoothKW = curSmoothC + (newKW - curSmoothC) * alphaC
  const finalKW = b.smoothKW < 0.8 ? 0 : Math.round(b.smoothKW)
  b.genKW = finalKW
  const curSmoothCh = typeof b.smoothChargeKW === 'number' ? b.smoothChargeKW : prevChKW
  b.smoothChargeKW = curSmoothCh + (newChargeKW - curSmoothCh) * Math.min(1, 6.0 * dt)
  const finalChKW = b.smoothChargeKW < 0.8 ? 0 : Math.round(b.smoothChargeKW)
  b.chargeKW = finalChKW
  if (finalKW !== prevKW || finalChKW !== prevChKW) regulatorPowerChanged = true
  recordBuildingWork(b, dt, working, tag)
  return regulatorPowerChanged
}
