import { game } from '@/app/session'
import { ensureAudio, sfxRotate } from '@/audio/effects'
import { getHeatPortLockedMask } from '@/buildings/connections'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building } from '@/core/types/building'
import { saveGame } from '@/persistence/local'
import { render } from '@/rendering/renderer'
import { element } from '@/ui/dom'
import { showToast } from '@/ui/hud'
import { hidePortConfigDrawer } from '@/ui/ports/drawer'
import { getMachineForcedInMask, getNeighborPortTag, getPortDirArrow } from '@/ui/ports/layout'
import { ui } from '@/ui/state'
import { renderPortCrossDiagram, type PortNode } from './cross'

export function renderElectrolyzerPortBar(x: number, y: number, b: Building<'electrolyzer'>) {
  if (!element('portsCrossGrid')) return
  hidePortConfigDrawer()
  const forced = getMachineForcedInMask(x, y, true)
  const hDir = typeof b.h2OutDir === 'number' ? b.h2OutDir : b.dir
  const oDir = typeof b.o2OutDir === 'number' ? b.o2OutDir : rotate(b.dir, 1)
  const cm = b.closedMask || 0
  const heatMask = getHeatPortLockedMask(game, x, y)
  const sig = `EL:${x},${y}:${forced}:${heatMask}:${cm}:${hDir}:${oDir}`
  if (sig === ui.storagePortLastSig) return
  ui.storagePortLastSig = sig

  const ports: PortNode[] = []
  for (const d of DIRECTIONS) {
    if ((heatMask & (1 << d)) !== 0) {
      ports.push({
        arrow: getPortDirArrow(d, 'bi'),
        role: '🔥导热',
        cls: 'is-conn',
        style: 'background:rgba(249,115,22,0.20);border-color:#fb923c;',
        roleStyle: 'background:rgba(249,115,22,0.34);color:#ffedd5;',
        nb: getNeighborPortTag(x, y, d),
        title: '已连接导热管/换热器，固定为导热接口',
        onClick: () => {
          ensureAudio()
          showToast('已连接导热管/换热器，此接口固定为导热')
        },
      })
      continue
    }
    const isClosed = (cm & (1 << d)) !== 0
    const isForced = !isClosed && (forced & (1 << d)) !== 0
    const isH2 = !isClosed && !isForced && d === hDir
    const isO2 = !isClosed && !isForced && d === oDir
    const mode = isClosed ? 'closed' : isH2 || isO2 ? 'out' : 'in'
    const role = isClosed ? '关' : isForced ? '入🔒' : isH2 ? 'H₂出' : isO2 ? 'O₂出' : '水入'
    const cls = isClosed ? 'is-closed' : isForced ? 'is-locked' : isH2 || isO2 ? 'is-out' : ''
    let style = ''
    let roleStyle = ''
    if (isH2) {
      style = 'background:rgba(244,114,182,0.18);border-color:#f472b6;'
      roleStyle = 'background:rgba(244,114,182,0.28);color:#fbcfe8;'
    } else if (isO2) {
      style = 'background:rgba(34,211,238,0.18);border-color:#22d3ee;'
      roleStyle = 'background:rgba(34,211,238,0.28);color:#cffafe;'
    }
    ports.push({
      arrow: getPortDirArrow(d, mode),
      role,
      cls,
      style,
      roleStyle,
      nb: getNeighborPortTag(x, y, d),
      title: '点击切换：水入 → H₂出 → O₂出 → 关',
      onClick: () => {
        ensureAudio()
        if (isForced) {
          b.closedMask = (b.closedMask || 0) | (1 << d)
          if (b.h2OutDir === d) b.h2OutDir = -1
          if (b.o2OutDir === d) b.o2OutDir = -1
        } else if (isClosed) {
          b.closedMask = (b.closedMask || 0) & ~(1 << d)
        } else if (!isH2 && !isO2) {
          b.h2OutDir = d
          if (b.o2OutDir === d) b.o2OutDir = -1
        } else if (isH2) {
          b.h2OutDir = -1
          b.o2OutDir = d
        } else {
          b.o2OutDir = -1
          b.closedMask = (b.closedMask || 0) | (1 << d)
        }
        ui.storagePortLastSig = ''
        sfxRotate()
        saveGame(game)
        renderElectrolyzerPortBar(x, y, b)
        render()
      },
    })
  }
  renderPortCrossDiagram(x, y, b, ports, '点击方向节点切换：水入 → H₂出 → O₂出 → 关')
}
