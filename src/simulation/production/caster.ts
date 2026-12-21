import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { AMBIENT_TEMP, CAST_MOLDS, DX, DY } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { cToK, kToC } from '@/data/substances'
import { hasPerk } from '@/progression/contracts'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { getSubstancePhaseAtC } from '@/simulation/chemistry/substances'
import { coolAndEmitEnvHeat, getEnvTemp } from '@/simulation/environment/temperature'
import { ensureFluidsMap, getFluidTotal, syncLegacyFluidFields } from '@/simulation/fluid/properties'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'

export function stepCaster(game: GameState, x: number, y: number, b: Building<'caster'>, dt: number) {
  const pFactor = b.powered ? b.powerRatio : 0
  if (!b.inFluids) b.inFluids = {}
  if (typeof b.temp !== 'number') b.temp = getEnvTemp(game, x, y)
  const mold = CAST_MOLDS.find((m) => m.id === (b.mold || 'gear')) || CAST_MOLDS[0]
  const cBody = 260

  // 1. Passive natural diffusion between caster body and surrounding air (no active cooling!)
  b.temp = coolAndEmitEnvHeat(game, x, y, b.temp, dt, 0.032, 0.35)

  // 2. Pull liquids from adjacent pipes / insulated_pipes / tanks on the 3 non-output sides
  for (const d of DIRECTIONS) {
    if (d === b.dir) continue
    const _caSrc = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!_caSrc) continue
    const nb = _caSrc.b
    if (!nb || !isContainer(nb)) continue
    const fMap = ensureFluidsMap(nb)
    const nbT = typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP
    const nbP = nb.pressure || 0
    const condMap: Amounts = {}
    for (const [k, v] of Object.entries(fMap)) {
      if (v <= 0.005) continue
      const phNb = getSubstancePhaseAtC(k, nbT, nbP)
      const phCa = getSubstancePhaseAtC(k, b.temp, 0)
      if (phNb !== 'gas' || phCa !== 'gas') {
        condMap[k] = v
      }
    }
    const filtMap = filterTankPortFluidMap(game, _caSrc.x, _caSrc.y, nb, _caSrc.portObj, (d + 2) % 4, condMap)
    const curIn = getFluidTotal(b.inFluids)
    let availL = 0
    const liqEquiv: Record<string, { eqL: number; isGasStored: boolean }> = {}
    for (const [k, v] of Object.entries(filtMap)) {
      const isGasStored = FLUIDS[k]?.kind === 'gas'
      const eqL = isGasStored ? v / 120 : v
      if (eqL > 0.002) {
        liqEquiv[k] = { eqL, isGasStored }
        availL += eqL
      }
    }
    if (availL > 0.01 && curIn < 6.0) {
      const takeL = Math.min(availL, 6.0 - curIn, 3.0 * dt)
      const frac = takeL / availL
      for (const [k, info] of Object.entries(liqEquiv)) {
        const addL = info.eqL * frac
        const subRaw = info.isGasStored ? addL * 120 : addL
        b.inFluids[k] = (b.inFluids[k] || 0) + addL
        fMap[k] = Math.max(0, (fMap[k] || 0) - subRaw)
        if (fMap[k] < 0.005) delete fMap[k]
      }
      b.inTemp = (curIn * (b.inTemp ?? nbT) + takeL * nbT) / (curIn + takeL)
      syncLegacyFluidFields(nb)
    }
  }
  const inTot = getFluidTotal(b.inFluids)

  // 3. Passive thermal equilibration between crucible fluid and caster body
  if (inTot > 0.01) {
    if (typeof b.inTemp !== 'number') b.inTemp = b.temp
    const cCru = Math.max(25, inTot * 32)
    const dTCru = (b.inTemp - b.temp) * (1 - Math.exp(-0.08 * dt))
    const qCru = (dTCru * (cCru * cBody)) / (cCru + cBody)
    b.inTemp -= qCru / cCru
    b.temp += qCru / cBody
  } else {
    b.inTemp = b.temp
  }

  // 4. Pour into mold cavity when enough liquid is accumulated
  if (!b.crafting && !b.outputItem && pFactor > 0 && inTot >= mold.needL - 0.005) {
    const usedMap: Amounts = {}
    const frac = Math.min(1, mold.needL / inTot)
    for (const [k, v] of Object.entries(b.inFluids)) {
      usedMap[k] = v * frac
      b.inFluids[k] = Math.max(0, v - usedMap[k])
      if (b.inFluids[k] < 0.005) delete b.inFluids[k]
    }
    b.activeMat = buildCastMaterial(usedMap, mold.id)
    b.castTemp = typeof b.inTemp === 'number' ? b.inTemp : b.temp
    b.crafting = true
    b.progress = 0
  }

  // 5. Generic passive heat transfer between mold contents (b.castTemp) & caster body (b.temp);
  //    solidification & demolding depend strictly on b.castTemp <= meltC (zero material special-casing!)
  let working = false
  let waitingCool = false
  const meltK =
    b.activeMat && typeof b.activeMat.meltK === 'number'
      ? b.activeMat.meltK
      : cToK(b.activeMat && typeof b.activeMat.meltC === 'number' ? b.activeMat.meltC : 500)
  const meltC = Math.round(kToC(meltK))
  if (b.crafting) {
    if (typeof b.castTemp !== 'number') b.castTemp = b.temp
    const cMold = Math.max(45, mold.needL * 42)
    const dTMold = (b.castTemp - b.temp) * (1 - Math.exp(-0.42 * dt))
    const qMold = (dTMold * (cMold * cBody)) / (cMold + cBody)
    b.castTemp -= qMold / cMold
    b.temp += qMold / cBody

    if (pFactor > 0) {
      working = true
      b.progress = Math.min(
        1,
        (b.progress || 0) + (dt * pFactor * (hasPerk(game, 'precision_mold') ? 1.35 : 1.0)) / mold.time,
      )
      if (b.progress >= 1) {
        if (cToK(b.castTemp) <= meltK) {
          b.crafting = false
          b.progress = 0
          b.outputItem = mold.item
          b.outputMat = b.activeMat
          game.emit({ type: 'produced', station: 'caster', x, y, color: b.outputMat?.color ?? '#ffcc81' })
          b.outputTemp = b.castTemp
          b.activeMat = null
        } else {
          waitingCool = true
        }
      }
    }
  }

  if (b.outputItem) {
    const nx = x + DX[b.dir],
      ny = y + DY[b.dir]
    if (
      tryInsertItem(
        game,
        nx,
        ny,
        b.outputItem,
        b.dir,
        typeof b.outputTemp === 'number' ? b.outputTemp : b.temp,
        b.outputMat || null,
      )
    ) {
      b.outputItem = null
      b.outputMat = null
    }
  }
  const tag = !b.powered
    ? '未供电'
    : pFactor <= 0
      ? '电网停电'
      : waitingCool
        ? `需降温 ${Math.round(b.castTemp)}°C→≤${meltC}°C`
        : b.crafting
          ? `铸造${b.activeMat ? b.activeMat.fullName : '中'}`
          : b.outputItem
            ? '出口堵塞'
            : `待浇注 (${inTot.toFixed(1)}/${mold.needL}L)`
  recordBuildingWork(b, dt * pFactor, working && pFactor > 0 && !waitingCool, tag)
}
