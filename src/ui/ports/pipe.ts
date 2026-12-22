import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { getHeatPortLockedMask, resolveThroughBridge } from '@/buildings/connections'
import { isContainer, isPipe } from '@/buildings/guards'
import { canHeatConductTarget } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building, Pipe } from '@/core/types/building'
import { DX, DY } from '@/data/balance'
import { saveGame } from '@/persistence/local'
import { render } from '@/rendering/renderer'
import { getPressureTier } from '@/simulation/fluid/properties'
import { element } from '@/ui/dom'
import { showToast } from '@/ui/hud'
import { hidePortConfigDrawer } from '@/ui/ports/drawer'
import { PORT_NB_SHORT, getNeighborPortTag, getPortDirArrow } from '@/ui/ports/layout'
import { ui } from '@/ui/state'
import { inBounds, isHub } from '@/world/grid'
import { renderPortCrossDiagram, type PortNode } from './cross'
const DIR_NAMES = ['北', '东', '南', '西']

export function renderPipePortBar(x: number, y: number, b: Pipe) {
  if (!element('portsCrossGrid')) return
  hidePortConfigDrawer()
  const cm = b.closedMask || 0
  let nbSig = ''
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    const res = inBounds(nx, ny) ? resolveThroughBridge(game, nx, ny, d) : null
    const nb = res ? res.b : null
    const brCnt = res && res.bridges ? res.bridges.length : 0
    nbSig += nb
      ? `${brCnt}:${nb.type}:${isPortClosed(nb, rotate(d, 2)) ? 1 : 0},`
      : isHub(game, nx, ny)
        ? 'H,'
        : '0,'
  }
  const heatMask = getHeatPortLockedMask(game, x, y)
  const sig = `PP:${x},${y}:${cm}:${heatMask}:${nbSig}`
  if (sig === ui.portSignature) return
  ui.portSignature = sig

  const ports: PortNode[] = []
  for (const d of DIRECTIONS) {
    if ((heatMask & (1 << d)) !== 0) {
      ports.push({
        arrow: getPortDirArrow(d, 'bi'),
        role: '⇄导热',
        cls: 'is-conn',
        style: 'background:rgba(249,115,22,0.20);border-color:#fb923c;',
        roleStyle: 'background:rgba(249,115,22,0.34);color:#ffedd5;',
        nb: getNeighborPortTag(x, y, d),
        title: '已连接导热管/换热器，固定为导热接口（仅传热不传流体）',
        onClick: () => {
          ensureAudio()
          showToast('已连接导热管/换热器，此接口固定为导热（仅传热不传流体）')
        },
      })
      continue
    }
    const nx = x + DX[d],
      ny = y + DY[d]
    const res = inBounds(nx, ny) ? resolveThroughBridge(game, nx, ny, d) : null
    const nb = res ? res.b : null
    const viaBridge = !!(res && res.bridges && res.bridges.length > 0)
    const opp = rotate(d, 2)
    const selfClosed = isPortClosed(b, d)
    const samePipeNb = !!(nb && isPipe(nb) && getPressureTier(nb.type) === getPressureTier(b.type))
    const nbClosed = samePipeNb && isPortClosed(nb, opp)
    const isAnyClosed = selfClosed || nbClosed
    const mode = isAnyClosed ? 'closed' : 'bi'
    const role = selfClosed ? '已断开' : nbClosed ? '邻侧断开' : '连通'
    const cls = isAnyClosed ? 'is-closed' : 'is-conn'
    const nbTag = viaBridge && nb ? `跨桥→${PORT_NB_SHORT[nb.type] || nb.type}` : getNeighborPortTag(x, y, d)
    ports.push({
      arrow: getPortDirArrow(d, mode),
      role,
      cls,
      style: '',
      roleStyle: '',
      nb: nbTag,
      title: isAnyClosed
        ? '点击打通此方向连接（可与相邻/跨桥管道连通）'
        : '点击封堵此方向（可与相邻管道独立平行）',
      onClick: () => {
        ensureAudio()
        if (selfClosed || nbClosed) {
          b.closedMask = (b.closedMask || 0) & ~(1 << d)
          if (samePipeNb) {
            nb.closedMask = (nb.closedMask || 0) & ~(1 << opp)
          }
        } else {
          b.closedMask = (b.closedMask || 0) | (1 << d)
        }
        ui.portSignature = ''
        sfxRotate()
        saveGame(game)
        renderPipePortBar(x, y, b)
        render()
      },
    })
  }
  renderPortCrossDiagram(x, y, b, ports, '点击方向节点切换：连通(⇄) ↔ 断开(✕)，轻松隔离平行管道')
}

export function renderHeatPipePortBar(x: number, y: number, b: Building<'heat_pipe'>) {
  if (!element('portsCrossGrid')) return
  hidePortConfigDrawer()
  const cm = b.closedMask || 0
  let nbSig = ''
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    const res = inBounds(nx, ny) ? resolveThroughBridge(game, nx, ny, d) : null
    const nb = res ? res.b : null
    const brCnt = res && res.bridges ? res.bridges.length : 0
    nbSig += nb
      ? `${brCnt}:${nb.type}:${isPortClosed(nb, rotate(d, 2)) ? 1 : 0},`
      : isHub(game, nx, ny)
        ? 'H,'
        : '0,'
  }
  const sig = `HP:${x},${y}:${cm}:${nbSig}`
  if (sig === ui.portSignature) return
  ui.portSignature = sig

  const ports: PortNode[] = []
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    const res = inBounds(nx, ny) ? resolveThroughBridge(game, nx, ny, d) : null
    const nb = res ? res.b : null
    const viaBridge = !!(res && res.bridges && res.bridges.length > 0)
    const opp = rotate(d, 2)
    const selfClosed = isPortClosed(b, d)
    const nbClosed = !!(nb && nb.type === 'heat_pipe' && isPortClosed(nb, opp))
    const isAnyClosed = selfClosed || nbClosed
    const isCompatible = !!(nb && canHeatConductTarget(nb.type))
    const isIncompatibleNb = !!(nb && !isCompatible)
    const mode = isAnyClosed ? 'closed' : 'bi'
    const role = selfClosed
      ? '已断开'
      : nbClosed
        ? '邻侧断开'
        : isCompatible
          ? '⇄导热'
          : isIncompatibleNb
            ? '不导热'
            : '待接'
    const cls = isAnyClosed ? 'is-closed' : isCompatible ? 'is-conn' : ''
    const style = isAnyClosed
      ? ''
      : isCompatible
        ? 'background:rgba(249,115,22,0.18);border-color:#fb923c;'
        : isIncompatibleNb
          ? 'background:rgba(100,116,139,0.14);border-color:rgba(148,163,184,0.45);'
          : ''
    const roleStyle = isAnyClosed
      ? ''
      : isCompatible
        ? 'background:rgba(249,115,22,0.32);color:#ffedd5;'
        : isIncompatibleNb
          ? 'background:rgba(100,116,139,0.28);color:#cbd5e1;'
          : 'background:rgba(148,163,184,0.18);color:#94a3b8;'
    const nbTag = viaBridge && nb ? `跨桥→${PORT_NB_SHORT[nb.type] || nb.type}` : getNeighborPortTag(x, y, d)
    const title = isAnyClosed
      ? '点击打通此方向导热连接'
      : isCompatible
        ? '已建立热传导连接，点击可断开此方向（可隔离平行导热管）'
        : isIncompatibleNb
          ? '相邻设备不支持直接导热（端口未封堵，点击可手动断开）'
          : '端口开放，等待连接支持导热的设施（点击可断开）'
    ports.push({
      arrow: getPortDirArrow(d, mode),
      role,
      cls,
      style,
      roleStyle,
      nb: nbTag,
      title,
      onClick: () => {
        ensureAudio()
        if (selfClosed || nbClosed) {
          b.closedMask = (b.closedMask || 0) & ~(1 << d)
          if (nb && nb.type === 'heat_pipe') nb.closedMask = (nb.closedMask || 0) & ~(1 << opp)
        } else {
          b.closedMask = (b.closedMask || 0) | (1 << d)
        }
        ui.portSignature = ''
        sfxRotate()
        saveGame(game)
        renderHeatPipePortBar(x, y, b)
        render()
      },
    })
  }
  renderPortCrossDiagram(
    x,
    y,
    b,
    ports,
    '导热管不区分输入输出：点击方向切换 导热(⇄) ↔ 断开(✕)，热量始终由高温向低温传导',
  )
}

export function renderHeatExchangerPortBar(x: number, y: number, b: Building<'heat_exchanger'>) {
  if (!element('portsCrossGrid')) return
  hidePortConfigDrawer()
  let nbSig = ''
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    const res = inBounds(nx, ny) ? resolveThroughBridge(game, nx, ny, d) : null
    const nb = res ? res.b : null
    const opp = rotate(d, 2)
    const nbC =
      nb && (nb.type === 'heat_pipe' || nb.type === 'heat_exchanger') && isPortClosed(nb, opp) ? 1 : 0
    nbSig += nb ? `${nb.type}:${nbC},` : '0,'
  }
  const sig = `HX:${b.isolated ? 1 : 0}:${x},${y}:${b.closedMask || 0}:${b.fluidClosedMask || 0}:${nbSig}`
  if (sig === ui.portSignature) return
  ui.portSignature = sig

  const ports: PortNode[] = []
  for (const d of DIRECTIONS) {
    const nx = x + DX[d],
      ny = y + DY[d]
    const res = inBounds(nx, ny) ? resolveThroughBridge(game, nx, ny, d) : null
    const nb = res ? res.b : null
    const viaBridge = !!(res && res.bridges && res.bridges.length > 0)
    const opp = rotate(d, 2)
    const selfHeatClosed = isPortClosed(b, d)
    const selfFluidClosed = ((b.fluidClosedMask || 0) & (1 << d)) !== 0
    const nbClosed = !!(
      nb &&
      (nb.type === 'heat_pipe' || nb.type === 'heat_exchanger') &&
      isPortClosed(nb, opp)
    )
    const isCompatible = !!(nb && !nbClosed && canHeatConductTarget(nb.type))
    const isIncompatibleNb = !!(nb && !nbClosed && !canHeatConductTarget(nb.type))
    const canFluidNb = !!(
      nb &&
      !nbClosed &&
      ((isContainer(nb) && getPressureTier(nb.type) === 'low') ||
        nb.type === 'heat_exchanger' ||
        nb.type === 'caster' ||
        nb.type === 'bottler' ||
        nb.type === 'pump' ||
        nb.type === 'vent' ||
        nb.type === 'regulator')
    )

    let role, cls, style, roleStyle, arrow, title
    if (b.isolated) {
      const closed = selfHeatClosed || selfFluidClosed
      role = closed ? '已关闭' : d % 2 === 0 ? '南北路' : '东西路'
      cls = closed ? 'is-closed' : 'is-conn'
      style = closed ? '' : d % 2 === 0 ? 'border-color:#58bfee' : 'border-color:#ffab75'
      roleStyle = ''
      arrow = getPortDirArrow(d, closed ? 'closed' : 'bi')
      title = '点击切换此侧通流状态'
    } else if (selfHeatClosed) {
      role = '✕ 已断开'
      cls = 'is-closed'
      style = ''
      roleStyle = ''
      arrow = getPortDirArrow(d, 'closed')
      title = '已断开该方向（不导热也不通流），点击恢复为「导热·通流」'
    } else if (nbClosed) {
      role = '邻侧断开'
      cls = 'is-closed'
      style = ''
      roleStyle = ''
      arrow = getPortDirArrow(d, 'closed')
      title = '相邻设备已断开该方向，点击可切换本侧模式'
    } else if (selfFluidClosed) {
      role = isCompatible ? '仅导热' : isIncompatibleNb ? '仅导热(不兼容)' : '空气换热'
      cls = isCompatible ? 'is-conn' : ''
      style = isCompatible
        ? 'background:rgba(245,158,11,0.22);border-color:#f59e0b;'
        : 'background:rgba(56,189,248,0.12);border-color:rgba(56,189,248,0.45);'
      roleStyle = isCompatible
        ? 'background:rgba(245,158,11,0.38);color:#fef3c7;'
        : 'background:rgba(56,189,248,0.24);color:#bae6fd;'
      arrow = getPortDirArrow(d, 'bi')
      title = '当前为「仅导热」模式（已断开气/液连通），点击切换为「已断开」'
    } else {
      role =
        isCompatible && canFluidNb
          ? '⇄导热·通流'
          : canFluidNb
            ? '通流'
            : isCompatible
              ? '⇄导热'
              : isIncompatibleNb
                ? '不导热'
                : '空气换热'
      cls = isCompatible || canFluidNb ? 'is-conn' : ''
      style =
        isCompatible && canFluidNb
          ? 'background:rgba(20,184,166,0.18);border-color:#2dd4bf;'
          : canFluidNb
            ? 'background:rgba(14,165,233,0.18);border-color:#38bdf8;'
            : isCompatible
              ? 'background:rgba(249,115,22,0.20);border-color:#fb923c;'
              : isIncompatibleNb
                ? 'background:rgba(100,116,139,0.14);border-color:rgba(148,163,184,0.45);'
                : 'background:rgba(56,189,248,0.12);border-color:rgba(56,189,248,0.45);'
      roleStyle =
        isCompatible && canFluidNb
          ? 'background:rgba(20,184,166,0.34);color:#ccfbf1;'
          : canFluidNb
            ? 'background:rgba(14,165,233,0.32);color:#e0f2fe;'
            : isCompatible
              ? 'background:rgba(249,115,22,0.34);color:#ffedd5;'
              : isIncompatibleNb
                ? 'background:rgba(100,116,139,0.28);color:#cbd5e1;'
                : 'background:rgba(56,189,248,0.24);color:#bae6fd;'
      arrow = getPortDirArrow(d, 'bi')
      title = '当前为「导热·通流」模式，点击切换为「仅导热」（可隔断流体连接）'
    }
    const nbTag = viaBridge && nb ? `跨桥→${PORT_NB_SHORT[nb.type] || nb.type}` : getNeighborPortTag(x, y, d)
    ports.push({
      arrow,
      role,
      cls,
      style,
      roleStyle,
      nb: nbTag,
      title,
      onClick: () => {
        ensureAudio()
        const bit = 1 << d
        const cm = b.closedMask || 0
        const fcm = b.fluidClosedMask || 0
        if (b.isolated) {
          b.closedMask = cm & ~bit
          b.fluidClosedMask = (cm | fcm) & bit ? fcm & ~bit : fcm | bit
        } else if (cm & bit) {
          // Closed -> Heat + Fluid open
          b.closedMask = cm & ~bit
          b.fluidClosedMask = fcm & ~bit
          showToast(`${DIR_NAMES[d]}侧已切换为「⇄导热·通流」`)
        } else if (fcm & bit) {
          // Heat only -> All closed
          b.closedMask = cm | bit
          b.fluidClosedMask = fcm | bit
          showToast(`${DIR_NAMES[d]}侧已断开（不导热·不通流）`)
        } else {
          // Heat + Fluid open -> Heat only
          b.closedMask = cm & ~bit
          b.fluidClosedMask = fcm | bit
          showToast(`${DIR_NAMES[d]}侧已切换为「仅导热」（已断开流体连接）`)
        }
        sfxRotate()
        saveGame(game)
        ui.portSignature = ''
        renderHeatExchangerPortBar(x, y, b)
        render()
      },
    })
  }
  renderPortCrossDiagram(
    x,
    y,
    b,
    ports,
    b.isolated
      ? '南北与东西独立通流，压差决定方向。两路只交换热量，各自可用高压或低压管。'
      : '点击方向循环切换：⇄导热·通流 ↔ 仅导热（隔断流体） ↔ ✕已断开；管内气/液持续与周围空气换热',
  )
}
