import { castingDie as die } from '@/data/components'
import { phaseContact, fusionCharge } from '../thermal/fusion'
import { contactHeat, mixedTemperature } from '../thermal/physics'
import { canCast } from '../fluid/feed'
import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import { AMBIENT_TEMP, CAST_MOLDS, DX, DY } from '@/data/balance'
import { cToK, kToC } from '@/data/substances'
import { hasPerk } from '@/progression/contracts'
import { buildCastMaterial } from '@/simulation/chemistry/materials'
import { coolAndEmitEnvHeat, getEnvTemp } from '@/simulation/environment/temperature'
import {
  getPhaseSubMap,
  getLiquidTotal,
  ensureFluidsMap,
  getFluidTotal,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'

export function stepCaster(game: GameState, x: number, y: number, b: Building<'caster'>, dt: number) {
  const pFactor = b.powered ? b.powerRatio : 0
  if (!b.inFluids) b.inFluids = {}
  if (typeof b.temp !== 'number') b.temp = getEnvTemp(game, x, y)
  const mold = CAST_MOLDS.find((m) => m.id === (b.mold || 'gear')) || CAST_MOLDS[0]
  const cBody = die.capacity

  // 1. Passive natural diffusion between caster body and surrounding air (no active cooling!)
  b.temp = coolAndEmitEnvHeat(game, x, y, b.temp, dt, die.cooling, 0.35)

  // 2. Pull liquids from adjacent pipes / insulated_pipes / tanks on the 3 non-output sides
  for (const d of DIRECTIONS) {
    if (d === b.dir) continue
    const _caSrc = resolveFluidSourceAcrossBridge(game, x, y, d)
    if (!_caSrc) continue
    const nb = _caSrc.b
    if (!nb || !isContainer(nb)) continue
    const fMap = nb.held && getLiquidTotal(nb.held) ? nb.held : ensureFluidsMap(nb)
    const nbT = typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP
    const filtMap = filterTankPortFluidMap(game, _caSrc.x, _caSrc.y, nb, _caSrc.portObj, (d + 2) % 4, fMap)
    const liquid = getPhaseSubMap(filtMap, 'liquid')
    // Loaded solvent must first release its gas in a tank.
    if (!canCast(liquid)) continue
    const curIn = getFluidTotal(b.inFluids)
    const availL = getFluidTotal(liquid)
    if (availL > 0.01 && curIn < die.bufferL) {
      const takeL = Math.min(availL, die.bufferL - curIn, die.inletRate * dt)
      const frac = takeL / availL
      b.inTemp = mixedTemperature(b.inTemp ?? nbT, b.inFluids, nbT, liquid, frac)
      for (const [k, volume] of Object.entries(liquid)) {
        const addL = volume * frac
        b.inFluids[k] = (b.inFluids[k] || 0) + addL
        fMap[k] = Math.max(0, (fMap[k] || 0) - addL)
      }
      syncLegacyFluidFields(nb)
    }
  }
  const inTot = getFluidTotal(b.inFluids)

  // 3. Passive thermal equilibration between crucible fluid and caster body
  if (inTot > 0.01) {
    if (typeof b.inTemp !== 'number') b.inTemp = b.temp
    const cCru = Math.max(25, inTot * die.crucibleCapacityPerL)
    const qCru = contactHeat(
      b.inTemp - b.temp,
      cCru,
      cBody,
      (die.crucibleRate * cCru * cBody) / (cCru + cBody),
      dt,
    )
    b.inTemp -= qCru / cCru
    b.temp += qCru / cBody
  } else {
    b.inTemp = b.temp
  }

  // 4. Pour into mold cavity when enough liquid is accumulated
  if (!b.crafting && !b.outputItem && pFactor > 0 && inTot >= mold.needL - 1e-8 && canCast(b.inFluids)) {
    const usedMap: Amounts = {}
    const frac = Math.min(1, mold.needL / inTot)
    for (const [k, v] of Object.entries(b.inFluids)) {
      usedMap[k] = v * frac
      b.inFluids[k] = Math.max(0, v - usedMap[k])
      if (b.inFluids[k] < 1e-8) delete b.inFluids[k]
    }
    b.activeMat = buildCastMaterial(usedMap, mold.id)
    b.castTemp = typeof b.inTemp === 'number' ? b.inTemp : b.temp
    b.solidFraction = 0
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
    const cMold = Math.max(45, mold.needL * die.mouldCapacityPerL)
    const qMold = contactHeat(
      b.castTemp - b.temp,
      cMold,
      cBody,
      (die.mouldRate * cMold * cBody) / (cMold + cBody),
      dt,
    )
    b.castTemp -= qMold / cMold
    b.temp += qMold / cBody
    const charge = b.activeMat?.comp && fusionCharge(b.activeMat.comp, mold.needL)
    if (charge) {
      const phase = phaseContact(
        b.castTemp,
        cMold,
        b.solidFraction ?? 0,
        kToC(meltK),
        charge.heat,
        b.temp,
        cBody,
        die.phaseConductance,
        dt,
      )
      b.castTemp = phase.temp
      b.solidFraction = phase.fraction
      b.temp = phase.wallTemp
    }

    if (pFactor > 0) {
      working = true
      b.progress = Math.min(
        1,
        (b.progress || 0) + (dt * pFactor * (hasPerk(game, 'precision_mold') ? 1.35 : 1.0)) / mold.time,
      )
      if (b.progress >= 1) {
        if (charge && (b.solidFraction ?? 0) >= 1 - 1e-9 && cToK(b.castTemp) <= meltK + 1e-8) {
          b.solidFraction = undefined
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
        ? (b.solidFraction ?? 0) > 0
          ? `凝固 ${Math.floor((b.solidFraction ?? 0) * 100)}% · 继续散热`
          : `需降温 ${Math.round(b.castTemp)}°C→≤${meltC}°C`
        : b.crafting
          ? `铸造${b.activeMat ? b.activeMat.fullName : '中'}`
          : b.outputItem
            ? '出口堵塞'
            : `待浇注 (${inTot.toFixed(1)}/${mold.needL}L)`
  recordBuildingWork(b, dt * pFactor, working && pFactor > 0 && !waitingCool, tag)
}
