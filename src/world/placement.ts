import { liquidName } from '@/simulation/fluid/liquids'
import { cellId, liquidAt, intakePoint, depositAt } from './space/geometry'
import { layout } from './space/layout'
import { flooded, lineFamily, postAt, touchesSpan, waterMount } from './space/lines'
import { supportedAt, unsupported } from './space/support'
import { getAdjacentChamberHosts, hasAdjacentChamber } from '@/buildings/chambers'
import { inferPipeDir, resolveThroughBridge } from '@/buildings/connections'
import { createBuilding } from '@/buildings/factory'
import { hasIntake, isBelt, isContainer, isTankBuilding } from '@/buildings/guards'
import { isBeltType, isConsumerMachine, isDragPipeTool, isThermalChamber } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { getAdjacentTankHosts, getTankHost, getTankStats, hasAdjacentTank, isTank } from '@/buildings/tanks'
import { DIRECTIONS } from '@/core/directions'
import type { Building, Container } from '@/core/types/building'
import type { GameState } from '@/core/types/game'
import type { Item } from '@/core/types/material'
import { AMBIENT_TEMP, COLS, DIR_ARROWS, DX, DY, PIPE_CAP_L, ROWS } from '@/data/balance'
import type { BuildingId } from '@/data/buildings'
import { COSTS, TERMINAL_SUPPLY_RADIUS, isBuildable } from '@/data/buildings'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import type { Tool } from '@/data/tools'
import { cloneSolidMat } from '@/simulation/chemistry/materials'
import { circleIntersectsTile, recomputePowerGrid } from '@/simulation/electricity/power'
import {
  ensureFluidsMap,
  getFluidMapKind,
  getFluidTotal,
  getGasCapSL,
  getPressureTier,
  getPrimaryFluidKey,
  syncLegacyFluidFields,
} from '@/simulation/fluid/properties'
import { getBuildingAt, getObstacle, getOre, inBounds, isHub, setBuildingAt } from '@/world/grid'
import type { DragTool } from './drag'

export function isPlaceableBuildingTool(tool: Tool): tool is Exclude<BuildingId, DragTool> {
  return isBuildable(tool) && !isBeltType(tool) && !isDragPipeTool(tool)
}

export function hasHoverPreview(tool: Tool): tool is BuildingId {
  return isBuildable(tool)
}

function hasTerminalCoverage(game: GameState, tx: number, ty: number) {
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (
        b &&
        b.type === 'terminal' &&
        circleIntersectsTile(x + 0.5, y + 0.5, TERMINAL_SUPPLY_RADIUS, tx, ty)
      ) {
        return true
      }
    }
  }
  return false
}

export type Placement =
  | { ok: false; reason: string; toast?: string }
  | {
      ok: true
      reason: string
      canReplaceBelt: boolean
      canReplacePipe: boolean
      canReplaceForBridge: boolean
      replacedCost: number
      netCost: number
    }

// A sealed line or vessel must be emptied before removing its last
// physical boundary. This also guards bridge replacement and box tools.
export function needsDrain(game: GameState, b: Building) {
  if (!game.world.space.enabled) return false
  if (hasIntake(b)) return getFluidTotal(b.inFluids ?? {}) > 0
  return (
    isContainer(b) &&
    (getFluidTotal(b.fluids) > 0 || getFluidTotal(b.held ?? {}) > 0 || getFluidTotal(b.frozen ?? {}) > 0)
  )
}

export function evaluatePlacement(
  game: GameState,
  x: number,
  y: number,
  type: BuildingId,
  dir: number = game.runtime.placeDir,
): Placement {
  if (!isBuildable(type)) return { ok: false, reason: '旧版设备仅供原位保留' }
  if (!inBounds(x, y)) return { ok: false, reason: '超出地图边界' }
  if (isHub(game, x, y)) return { ok: false, reason: '交易中心不可覆盖' }
  const obs = getObstacle(game, x, y)
  const id = cellId(x, y, game.world.level)
  const w = game.world,
    s = w.space
  const post = postAt(s, id)
  if (post !== undefined && (post !== id || !lineFamily(type)))
    return { ok: false, reason: '支架占用', toast: '支架顶只承载线路和排放口' }
  if (type === 'belt' && flooded(w, id))
    return { ok: false, reason: '普通带不能浸液', toast: '改用隧道带或切换自动支架' }
  const existing = getBuildingAt(game, x, y)
  if ((s.enabled || w.level !== 0) && !w.preview) {
    const direct = supportedAt(w, id, type === 'pump')
    if (!direct || s.joints.size || touchesSpan(w, id)) {
      const facing = isBelt(existing)
        ? existing.dir
        : type === 'valve' && existing?.type === 'pipe'
          ? inferPipeDir(game, x, y)
          : dir
      if (
        (!direct && !lineFamily(type)) ||
        unsupported(layout(game, new Map([[id, createBuilding(type, facing)]])).world) !== null
      )
        return {
          ok: false,
          reason: '缺少支撑或占用坡段',
          toast: lineFamily(type) ? '请从有支撑处拖动，或在此搭建支架' : '请先铺底板或避开立体线路',
        }
    }
  }
  const canReplaceBelt =
    isBelt(existing) &&
    (type === 'splitter' ||
      type === 'merger' ||
      type === 'storage' ||
      (isBeltType(type) && type !== existing.type))
  const canReplacePipe = type === 'valve' && existing?.type === 'pipe'
  const canReplaceForBridge =
    type === 'bridge' && !!existing && (isBelt(existing) || isDragPipeTool(existing.type))
  if (!w.preview && canReplaceForBridge && s.enabled && isBelt(existing) && existing.item)
    return { ok: false, reason: '传送带上有货物', toast: '请先移走货物再改桥' }
  if (!w.preview && canReplaceForBridge && needsDrain(game, existing))
    return { ok: false, reason: '管内有余量', toast: '先排空管内库存再改桥' }
  if (existing && !canReplaceBelt && !canReplacePipe && !canReplaceForBridge)
    return { ok: false, reason: '已有建筑' }
  if (obs === 'earth') return { ok: false, reason: '实体地层', toast: '请在地面上方建造' }
  if (type === 'pump') {
    const point = intakePoint(game.world, id)
    const bed = depositAt(game.world.space, point.cell)
    if (
      (obs !== 'water' || game.world.space.hydrology) &&
      (bed > point.height || liquidAt(game.world.space, point.cell) + bed <= point.height)
    )
      return { ok: false, reason: '需要液体', toast: '将泵放在天然水域或有液体的格子上' }
    const intake = game.world.space.liquids.get(point.cell)?.layers[0]
    const netCost = game.runtime.creativeMode ? 0 : COSTS[type] || 0
    if (!game.runtime.creativeMode && game.economy.coins < netCost)
      return { ok: false, reason: `金币不足 $${netCost}`, toast: `金币不足，需要 $${netCost}` }
    const hasPwr = hasTerminalCoverage(game, x, y)
    return {
      ok: true,
      reason: (intake ? '取液 · ' + liquidName(intake.fluids) : '天然水域取液') + (hasPwr ? '' : ' · 需供电'),
      canReplaceBelt: false,
      canReplacePipe: false,
      canReplaceForBridge: false,
      replacedCost: 0,
      netCost,
    }
  }
  if (obs === 'water' && !(s.hydrology && waterMount(type)))
    return { ok: false, reason: '水域无法建造', toast: '水域无法建造（仅限液体泵）' }
  if (obs === 'rock') return { ok: false, reason: '岩石障碍', toast: '岩石障碍无法建造，请绕行铺设' }

  if (type === 'chamber_ext') {
    if (!hasAdjacentChamber(game, x, y))
      return {
        ok: false,
        reason: '需紧贴反应腔或扩展模块',
        toast: '扩展腔体必须紧贴电热反应腔或已有扩展模块放置',
      }
    if (getAdjacentChamberHosts(game, x, y, false).size > 1)
      return {
        ok: false,
        reason: '不可桥接两座独立反应腔',
        toast: '扩展腔体不能同时桥接两座独立的电热反应腔',
      }
  }
  if (isThermalChamber(type)) {
    if (getAdjacentChamberHosts(game, x, y, true).size > 0)
      return {
        ok: false,
        reason: '不可贴靠其他反应腔扩展模块',
        toast: '新反应腔/火炉不能直接贴靠其他腔体的扩展模块',
      }
  }
  if (type === 'tank_ext') {
    if (!hasAdjacentTank(game, x, y))
      return {
        ok: false,
        reason: '需紧贴储罐或储罐扩展模块',
        toast: '储罐扩展模块必须紧贴普通储罐、高压储罐或已有储罐扩展放置',
      }
    if (getAdjacentTankHosts(game, x, y, false).size > 1)
      return { ok: false, reason: '不可桥接两座独立储罐', toast: '储罐扩展模块不能同时桥接两座独立的储罐' }
  }
  if (isTank(type)) {
    if (getAdjacentTankHosts(game, x, y, true).size > 0)
      return {
        ok: false,
        reason: '不可贴靠其他储罐的扩展模块',
        toast: '新储罐不能直接贴靠其他储罐的扩展模块',
      }
  }
  const ore = getOre(game, x, y)
  if (type === 'miner') {
    if (!ore) return { ok: false, reason: '缺少矿脉', toast: '采矿机必须放在矿脉（蓝/橙/黑晶石）上' }
    const netCost = game.runtime.creativeMode ? 0 : COSTS[type] || 0
    if (!game.runtime.creativeMode && game.economy.coins < netCost)
      return { ok: false, reason: `金币不足 $${netCost}`, toast: `金币不足，需要 $${netCost}` }
    const hasPwr = hasTerminalCoverage(game, x, y)
    return {
      ok: true,
      reason: hasPwr ? `可开采 ${ITEMS[ore]?.name ?? ore}` : `可开采 (需供电)`,
      canReplaceBelt: false,
      canReplacePipe: false,
      canReplaceForBridge: false,
      replacedCost: 0,
      netCost,
    }
  }
  if (!isBeltType(type) && !isDragPipeTool(type) && type !== 'bridge' && ore) {
    return { ok: false, reason: '矿脉仅限采矿机', toast: '矿脉上只能放置采矿机、传送带、管道或运输桥' }
  }
  const replacedCost = canReplaceBelt
    ? COSTS[existing.type] || COSTS.belt
    : canReplacePipe
      ? COSTS.pipe
      : canReplaceForBridge
        ? COSTS[existing.type] || 0
        : 0
  const netCost = game.runtime.creativeMode ? 0 : Math.max(0, (COSTS[type] || 0) - replacedCost)
  if (!game.runtime.creativeMode && game.economy.coins < netCost) {
    return { ok: false, reason: `金币不足 $${netCost}`, toast: `金币不足，需要 $${netCost}` }
  }
  const meta = {
    ok: true as const,
    canReplaceBelt,
    canReplacePipe,
    canReplaceForBridge,
    replacedCost,
    netCost,
  }
  if (canReplaceBelt) {
    return { ...meta, reason: `替换传送带 (${DIR_ARROWS[existing.dir]})` }
  }
  if (canReplacePipe) {
    return { ...meta, reason: `覆盖管道 (${DIR_ARROWS[inferPipeDir(game, x, y)]})` }
  }
  if (canReplaceForBridge) {
    const rLbl =
      existing.type === 'insulated_belt'
        ? '隧道传送带'
        : existing.type === 'belt'
          ? '传送带'
          : existing.type === 'hp_pipe'
            ? '高压管'
            : existing.type === 'insulated_pipe'
              ? '隔热管'
              : existing.type === 'heat_pipe'
                ? '导热管'
                : '低压管'
    if (isContainer(existing)) {
      const fTot = getFluidTotal(existing.fluids || {})
      if (fTot > 0.05) {
        const fKind = getFluidMapKind(existing.fluids || {})
        const unit = fKind === 'gas' ? 'SL' : 'L'
        const amtStr = fKind === 'gas' ? Math.round(fTot) + unit : fTot.toFixed(1) + unit
        return { ...meta, reason: `覆盖${rLbl}为运输桥 (含${amtStr}，优先回挤/余量弃掉)` }
      }
    } else if (isBelt(existing) && existing.item) {
      const iName = ITEMS[existing.item.type]?.name || '物品'
      return { ...meta, reason: `覆盖传送带为运输桥 (含${iName}将弃掉)` }
    }
    return { ...meta, reason: `覆盖${rLbl}为运输桥` }
  }
  if (isConsumerMachine(type) && !hasTerminalCoverage(game, x, y)) {
    return { ...meta, reason: '可建造 (未通电)' }
  }
  if (type === 'chamber_ext')
    return {
      ...meta,
      reason: game.runtime.creativeMode ? '可拼接扩展腔体 (免费)' : `可拼接扩展腔体 ($${COSTS.chamber_ext})`,
    }
  if (type === 'tank_ext')
    return {
      ...meta,
      reason: game.runtime.creativeMode ? '可拼接储罐扩展 (免费)' : `可拼接储罐扩展 ($${COSTS.tank_ext})`,
    }
  if (type === 'terminal') return { ...meta, reason: '供电半径 3.5 格' }
  if (type === 'relay') return { ...meta, reason: '无线中继 8.0 格' }
  return { ...meta, reason: '可建造' }
}

// ===== Building Placement & Demolish =====
// Evacuate fluids from a pipe being replaced by a zero-volume bridge into adjacent connected same-tier pipes/tanks
function evacuatePipeFluidsToNeighbors(game: GameState, x: number, y: number, srcPipe: Container) {
  const srcMap = ensureFluidsMap(srcPipe)
  let remTot = getFluidTotal(srcMap)
  const srcKind = getFluidMapKind(srcMap)
  const primaryKey = getPrimaryFluidKey(srcMap)
  if (remTot <= 0.05) return { moved: 0, lost: 0, kind: srcKind, primaryKey }

  const tier = getPressureTier(srcPipe.type)
  const srcTemp = typeof srcPipe.temp === 'number' ? srcPipe.temp : AMBIENT_TEMP
  const targets = []
  const seen = new Set([srcPipe])

  for (const d of DIRECTIONS) {
    if (isPortClosed(srcPipe, d)) continue
    const nx = x + DX[d],
      ny = y + DY[d]
    if (!inBounds(nx, ny)) continue
    const res = resolveThroughBridge(game, nx, ny, d)
    const rawNb = res ? res.b : null
    if (!rawNb) continue
    const opp = (d + 2) % 4
    if (isPortClosed(rawNb, opp)) continue

    let dst = null,
      dx = res.x,
      dy = res.y
    if (rawNb.type === 'tank_ext') {
      const th = getTankHost(game, res.x, res.y)
      if (th && th.b && getPressureTier(th.b.type) === tier) {
        dst = th.b
        dx = th.x
        dy = th.y
      }
    } else if (isContainer(rawNb) && getPressureTier(rawNb.type) === tier) {
      if (rawNb.type === 'valve' && (!rawNb.open || (rawNb.dir !== d && rawNb.dir !== opp))) continue
      dst = rawNb
    }
    if (!dst || seen.has(dst)) continue
    seen.add(dst)
    targets.push({ b: dst, x: dx, y: dy })
  }

  let movedTotal = 0
  for (const t of targets) {
    if (remTot <= 0.01) break
    const dst = t.b
    const dstMap = ensureFluidsMap(dst)
    const dstTot = getFluidTotal(dstMap)
    const dstKind = getFluidMapKind(dstMap)
    if (dstTot > 0.05 && dstKind && dstKind !== srcKind) continue

    let cap: number
    if (isTankBuilding(dst)) {
      const ts = getTankStats(game, t.x, t.y)
      cap = srcKind === 'gas' ? getGasCapSL(dst.type) : ts.capL
    } else {
      cap = srcKind === 'gas' ? getGasCapSL(dst.type) : PIPE_CAP_L
    }
    const freeCap = Math.max(0, cap - dstTot)
    if (freeCap <= 0.01) continue

    const sendAmt = Math.min(remTot, freeCap)
    const frac = sendAmt / remTot
    const dstTemp = typeof dst.temp === 'number' ? dst.temp : AMBIENT_TEMP
    for (const k of Object.keys(srcMap)) {
      const take = (srcMap[k] || 0) * frac
      if (take > 1e-6) {
        dstMap[k] = (dstMap[k] || 0) + take
        srcMap[k] = Math.max(0, (srcMap[k] || 0) - take)
        if (srcMap[k] < 0.005) delete srcMap[k]
      }
    }
    const newDstTot = dstTot + sendAmt
    dst.temp = newDstTot > 0.01 ? (dstTemp * dstTot + srcTemp * sendAmt) / newDstTot : srcTemp
    syncLegacyFluidFields(dst)
    movedTotal += sendAmt
    remTot = getFluidTotal(srcMap)
  }
  return { moved: movedTotal, lost: remTot, kind: srcKind, primaryKey }
}

export function placeAt(
  game: GameState,
  x: number,
  y: number,
  type: BuildingId,
  dir: number,
  silentCostToast = false,
) {
  if (!applyPlacement(game, x, y, type, dir, silentCostToast)) return false
  finishPlacement(game)
  return true
}

/** 一次或一段连续铺设只重算一次电网、写一次存档。 */
export function finishPlacement(game: GameState) {
  recomputePowerGrid(game)
  game.emit({ type: 'place' })
  game.emit({ type: 'save' })
  game.emit({ type: 'hud' })
}

export function applyPlacement(
  game: GameState,
  x: number,
  y: number,
  type: BuildingId,
  dir: number,
  silentCostToast = false,
) {
  const ev = evaluatePlacement(game, x, y, type, dir)
  if (!ev.ok) {
    if (!silentCostToast && ev.toast) game.emit({ type: 'toast', message: ev.toast })
    return false
  }
  const existing = getBuildingAt(game, x, y)
  const { canReplaceBelt, canReplacePipe, canReplaceForBridge, replacedCost, netCost } = ev

  const finalDir =
    canReplaceBelt && isBelt(existing) ? existing.dir : canReplacePipe ? inferPipeDir(game, x, y) : dir
  const cloneSolidItem = (it: Item) => ({
    type: it.type,
    temp: typeof it.temp === 'number' ? it.temp : AMBIENT_TEMP,
    mat: cloneSolidMat(it.mat),
    meltProg: it.meltProg || 0,
  })
  const carriedItem =
    canReplaceBelt &&
    isBelt(existing) &&
    existing.item &&
    (type === 'storage' || isBeltType(type) || type === 'splitter')
      ? {
          ...cloneSolidItem(existing.item),
          progress: existing.item.progress ?? 0.5,
          fromDir: existing.item.fromDir ?? (finalDir + 2) % 4,
        }
      : null
  let carriedFluid = null
  if (canReplacePipe && existing?.type === 'pipe') {
    const fm = ensureFluidsMap(existing)
    const fTot = getFluidTotal(fm)
    if (fTot > 1e-4 || needsDrain(game, existing)) {
      carriedFluid = {
        fluids: { ...fm },
        frozen: existing.frozen && { ...existing.frozen },
        held: existing.held && { ...existing.held },
        temp: typeof existing.temp === 'number' ? existing.temp : AMBIENT_TEMP,
      }
    }
  }
  const bridgeEvac =
    canReplaceForBridge && existing && isContainer(existing)
      ? evacuatePipeFluidsToNeighbors(game, x, y, existing)
      : null
  const bridgeLostItem =
    canReplaceForBridge && existing && isBelt(existing) && existing.item ? existing.item.type : null
  game.economy.coins -= netCost
  const dst = createBuilding(type, finalDir)
  setBuildingAt(game, x, y, dst)
  if (carriedItem) {
    if (dst.type === 'storage') {
      dst.items.push({
        type: carriedItem.type,
        temp: carriedItem.temp,
        mat: carriedItem.mat,
        meltProg: carriedItem.meltProg,
      })
    } else if (isBelt(dst) || dst.type === 'splitter') {
      dst.item = {
        type: carriedItem.type,
        temp: carriedItem.temp,
        mat: carriedItem.mat,
        meltProg: carriedItem.meltProg,
        progress: carriedItem.progress,
        fromDir: carriedItem.fromDir,
        moved: false,
      }
    }
  }
  if (carriedFluid && dst.type === 'valve') {
    dst.fluids = { ...carriedFluid.fluids }
    if (carriedFluid.frozen) dst.frozen = carriedFluid.frozen
    if (carriedFluid.held) dst.held = carriedFluid.held
    dst.temp = carriedFluid.temp
    syncLegacyFluidFields(dst)
  }
  if (canReplaceBelt) {
    game.runtime.placeDir = dst.dir
    if (replacedCost > 0)
      game.emit({ type: 'float', x: x + 0.5, y: y + 0.4, text: `+$${replacedCost} 回收`, color: '#34d399' })
  } else if (canReplacePipe) {
    game.runtime.placeDir = dst.dir
    game.emit({ type: 'float', x: x + 0.5, y: y + 0.4, text: `+$${COSTS.pipe} 回收`, color: '#34d399' })
  } else if (canReplaceForBridge) {
    if (replacedCost > 0)
      game.emit({ type: 'float', x: x + 0.5, y: y + 0.4, text: `+$${replacedCost} 回收`, color: '#34d399' })
    if (bridgeEvac) {
      const unit = bridgeEvac.kind === 'gas' ? 'SL' : 'L'
      const fName = (bridgeEvac.primaryKey && FLUIDS[bridgeEvac.primaryKey]?.name) || '流体'
      const fmtAmt = (v: number) => (bridgeEvac.kind === 'gas' ? Math.round(v) + unit : v.toFixed(1) + unit)
      if (bridgeEvac.lost > 0.05) {
        game.emit({
          type: 'float',
          x: x + 0.5,
          y: y + 0.1,
          text: `弃掉 ${fmtAmt(bridgeEvac.lost)} ${fName}`,
          color: '#fb923c',
        })
        if (!silentCostToast)
          game.emit({
            type: 'toast',
            message: `覆盖运输桥：已回挤 ${fmtAmt(bridgeEvac.moved)}，余量 ${fmtAmt(bridgeEvac.lost)} ${fName} 无法容纳已弃掉`,
          })
      } else if (bridgeEvac.moved > 0.05) {
        game.emit({
          type: 'float',
          x: x + 0.5,
          y: y + 0.1,
          text: `已回挤 ${fmtAmt(bridgeEvac.moved)}`,
          color: '#38bdf8',
        })
      }
    } else if (bridgeLostItem) {
      const iName = (ITEMS[bridgeLostItem] && ITEMS[bridgeLostItem].name) || '物品'
      game.emit({ type: 'float', x: x + 0.5, y: y + 0.1, text: `弃掉 ${iName}`, color: '#fb923c' })
    }
  }
  return true
}

export function demolishAt(game: GameState, x: number, y: number) {
  if (!inBounds(x, y) || isHub(game, x, y)) return false
  const b = getBuildingAt(game, x, y)
  if (!b) return false
  if (needsDrain(game, b)) {
    game.emit({ type: 'toast', message: '仍有流体 · 请先接管排空或在仪表中排至本格' })
    return false
  }
  if (
    game.world.space.enabled &&
    unsupported(layout(game, new Map([[cellId(x, y, game.world.level), null]])).world) !== null
  ) {
    game.emit({ type: 'toast', message: '邻段会失去支撑，请先补架或一并拆除' })
    return false
  }
  const refund = game.runtime.creativeMode ? 0 : COSTS[b.type] || 0
  game.economy.coins += refund
  setBuildingAt(game, x, y, null)
  game.emit({ type: 'removed', x, y })
  recomputePowerGrid(game)
  game.emit({
    type: 'float',
    x: x + 0.5,
    y: y + 0.5,
    text: game.runtime.creativeMode ? '已拆除' : `+$${refund}`,
    color: '#34d399',
  })
  game.emit({ type: 'demolish' })
  game.emit({ type: 'save' })
  game.emit({ type: 'hud' })
  return true
}
