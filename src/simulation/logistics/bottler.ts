import { resolveFluidSourceAcrossBridge } from '@/buildings/connections'
import { isContainer } from '@/buildings/guards'
import { filterTankPortFluidMap } from '@/buildings/ports'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import type { Building } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Item } from '@/core/types/material'
import {
  AMBIENT_TEMP,
  BOTTLER_GAS_SL,
  BOTTLER_LIQ_L,
  BOTTLER_PULL_GAS_SLS,
  BOTTLER_PULL_LIQ_LS,
  DX,
  DY,
} from '@/data/balance'
import {
  ensureFluidsMap,
  getFluidMapKind,
  getFluidTotal,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { tryInsertItem } from '@/simulation/logistics/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'

export function stepBottler(game: GameState, x: number, y: number, b: Building<'bottler'>, dt: number) {
  if (!Array.isArray(b.outQueue)) b.outQueue = []
  const fMap = ensureFluidsMap(b)
  const ox = x + DX[b.dir]
  const oy = y + DY[b.dir]
  let working = false
  let tag = b.mode === 'empty' ? '待卸罐' : '待灌装'

  if (b.mode === 'empty') {
    const curTot = getFluidTotal(fMap)
    if (curTot > 0.005) {
      const fKind = getFluidMapKind(fMap) || 'liquid'
      const rate = fKind === 'gas' ? BOTTLER_PULL_GAS_SLS : BOTTLER_PULL_LIQ_LS
      const want = Math.min(curTot, rate * dt)
      const sent = pushFluidToTarget(game, ox, oy, b.dir, fMap, want, b.temp ?? AMBIENT_TEMP, 'low', 1.8)
      if (sent > 1e-4) {
        const frac = Math.min(1, sent / curTot)
        for (const [fk, amount] of Object.entries(fMap)) {
          const left = amount * (1 - frac)
          if (left < 1e-4) delete fMap[fk]
          else fMap[fk] = left
        }
        syncLegacyFluidFields(b)
        working = true
        tag = `排液/气中 (${fKind === 'gas' ? Math.round(getFluidTotal(fMap)) + 'SL' : getFluidTotal(fMap).toFixed(1) + 'L'})`
      } else {
        tag = '出口堵塞'
      }
    }
  } else {
    // Fill mode: pull fluid from 3 non-output sides, seal canister at 10L liquid / 100SL gas, push to front belt
    if (b.outQueue.length > 0) {
      const head = requiredAt(b.outQueue, 0)
      if (tryInsertItem(game, ox, oy, head.type, b.dir, head.temp ?? AMBIENT_TEMP, head.mat || null, 0)) {
        b.outQueue.shift()
        working = true
      }
    }
    for (const d of DIRECTIONS) {
      if (d === b.dir) continue
      const srcRes = resolveFluidSourceAcrossBridge(game, x, y, d)
      if (!srcRes) continue
      const nb = srcRes.b
      if (!nb || !isContainer(nb)) continue
      const nbMap = ensureFluidsMap(nb)
      const filt = filterTankPortFluidMap(game, srcRes.x, srcRes.y, nb, srcRes.portObj, (d + 2) % 4, nbMap)
      const avail = getFluidTotal(filt)
      if (avail <= 0.005) continue
      const inKind = getFluidMapKind(filt)
      if (!inKind) continue
      const curTot = getFluidTotal(fMap)
      const curKind = curTot > 0.005 ? getFluidMapKind(fMap) : null
      if (curKind && curKind !== inKind) continue
      const cap = inKind === 'gas' ? BOTTLER_GAS_SL : BOTTLER_LIQ_L
      const pullRate = inKind === 'gas' ? BOTTLER_PULL_GAS_SLS : BOTTLER_PULL_LIQ_LS
      const room = Math.max(0, cap - curTot)
      if (room <= 0.005) continue
      const take = Math.min(avail, room, pullRate * dt)
      if (take <= 1e-4) continue
      const frac = take / avail
      const nbT = typeof nb.temp === 'number' ? nb.temp : AMBIENT_TEMP
      const prevT = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
      b.temp = curTot + take > 1e-4 ? (prevT * curTot + nbT * take) / (curTot + take) : nbT
      for (const [fk, fv] of Object.entries(filt)) {
        if (fv <= 1e-4) continue
        const amt = Math.min(nbMap[fk] || 0, fv * frac)
        if (amt <= 1e-5) continue
        nbMap[fk] = Math.max(0, (nbMap[fk] || 0) - amt)
        if (nbMap[fk] < 1e-4) delete nbMap[fk]
        fMap[fk] = (fMap[fk] || 0) + amt
      }
      syncLegacyFluidFields(nb)
      syncLegacyFluidFields(b)
      working = true
    }
    const curTot = getFluidTotal(fMap)
    const curKind = curTot > 0.005 ? getFluidMapKind(fMap) : null
    const cap = curKind === 'gas' ? BOTTLER_GAS_SL : BOTTLER_LIQ_L
    if (curKind && curTot >= cap - 1e-3 && b.outQueue.length < 2) {
      const sealed: Item = {
        type: 'canister',
        temp: b.temp ?? AMBIENT_TEMP,
        mat: { kind: 'canister', fluidKind: curKind, fluids: { ...fMap }, temp: b.temp ?? AMBIENT_TEMP },
        meltProg: 0,
      }
      b.fluids = {}
      syncLegacyFluidFields(b)
      b.outQueue.push(sealed)
      const head = requiredAt(b.outQueue, 0)
      if (tryInsertItem(game, ox, oy, head.type, b.dir, head.temp ?? AMBIENT_TEMP, head.mat || null, 0)) {
        b.outQueue.shift()
      }
      working = true
      tag = '封装出罐'
    } else if (curTot > 0.005) {
      tag = `灌装中 ${curKind === 'gas' ? Math.round(curTot) + '/' + BOTTLER_GAS_SL + 'SL' : curTot.toFixed(1) + '/' + BOTTLER_LIQ_L + 'L'}`
    } else if (b.outQueue.length > 0) {
      tag = '出口堵塞'
    }
  }
  recordBuildingWork(b, dt, working, tag)
}
