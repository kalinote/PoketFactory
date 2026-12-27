import { isConsumerMachine } from '@/buildings/kinds'
import type { Building } from '@/core/types/building'
import { ctx as stage } from '@/rendering/surface'
import { ui } from '@/ui/state'

import { drawChamber, drawChamberExt } from './machines/chamber'
import {
  drawCompressor,
  drawIntake,
  drawMembrane,
  drawPump,
  drawRegulator,
  drawSteamTrap,
  drawTank,
  drawTankExt,
  drawValve,
  drawVent,
} from './machines/fluid'
import {
  drawCell,
  drawPlaceholder,
  drawHydroTurbine,
  drawRelay,
  drawSolar,
  drawTerminal,
  drawTurbine,
} from './machines/power'
import {
  drawAssembler,
  drawCaster,
  drawElectrolyzer,
  drawGasSep,
  drawHeatExchanger,
  drawMiner,
} from './machines/processing'
import {
  drawBottler,
  drawBridge,
  drawMerger,
  drawPacker,
  drawSplitter,
  drawStorage,
} from './machines/transport'
export function drawMachineTile(x: number, y: number, b: Building, isPreview = false, ctx = stage) {
  const px = x * ui.tileSize
  const py = y * ui.tileSize
  const cx = px + ui.tileSize / 2
  const cy = py + ui.tileSize / 2

  const frame = { ctx, x, y, px, py, cx, cy, isPreview }
  switch (b.type) {
    case 'pump':
      drawPump(b, frame)
      break

    case 'intake':
      drawIntake(b, frame)
      break

    case 'valve':
      drawValve(b, frame)
      break

    case 'tank_ext':
      drawTankExt(b, frame)
      break

    case 'tank':
    case 'hp_tank':
      drawTank(b, frame)
      break

    case 'compressor':
      drawCompressor(b, frame)
      break

    case 'regulator':
      drawRegulator(b, frame)
      break

    case 'cell':
      drawCell(b, frame)
      break

    case 'turbine':
      drawTurbine(b, frame)
      break

    case 'hydro_turbine':
      drawHydroTurbine(b, frame)
      break

    case 'heat_exchanger':
      drawHeatExchanger(b, frame)
      break

    case 'membrane':
      drawMembrane(b, frame)
      break
    case 'gas_sep':
      drawGasSep(b, frame)
      break

    case 'electrolyzer':
      drawElectrolyzer(b, frame)
      break

    case 'steam_trap':
      drawSteamTrap(b, frame)
      break

    case 'vent':
      drawVent(b, frame)
      break

    case 'packer':
      drawPacker(b, frame)
      break

    case 'bottler':
      drawBottler(b, frame)
      break

    case 'storage':
      drawStorage(b, frame)
      break

    case 'merger':
      drawMerger(b, frame)
      break

    case 'bridge':
      drawBridge(b, frame)
      break

    case 'splitter':
      drawSplitter(b, frame)
      break

    case 'miner':
      drawMiner(b, frame)
      break

    case 'smelter':
    case 'furnace':
      drawChamber(b, frame)
      break

    case 'chamber_ext':
      drawChamberExt(b, frame)
      break

    case 'caster':
      drawCaster(b, frame)
      break

    case 'assembler':
      drawAssembler(b, frame)
      break

    case 'solar':
      drawSolar(frame)
      break

    case 'placeholder':
      drawPlaceholder(frame)
      break

    case 'relay':
      drawRelay(frame)
      break

    case 'terminal':
      drawTerminal(frame)
      break
  }

  // Visual sealed indicator on any closed port face
  if (!isPreview && b.closedMask) {
    ctx.save()
    ctx.strokeStyle = '#ef4444'
    ctx.lineWidth = 2.6
    ctx.lineCap = 'round'
    const padE = ui.tileSize * 0.24
    if (b.closedMask & 1) {
      ctx.beginPath()
      ctx.moveTo(px + padE, py + 3)
      ctx.lineTo(px + ui.tileSize - padE, py + 3)
      ctx.stroke()
    }
    if (b.closedMask & 2) {
      ctx.beginPath()
      ctx.moveTo(px + ui.tileSize - 3, py + padE)
      ctx.lineTo(px + ui.tileSize - 3, py + ui.tileSize - padE)
      ctx.stroke()
    }
    if (b.closedMask & 4) {
      ctx.beginPath()
      ctx.moveTo(px + padE, py + ui.tileSize - 3)
      ctx.lineTo(px + ui.tileSize - padE, py + ui.tileSize - 3)
      ctx.stroke()
    }
    if (b.closedMask & 8) {
      ctx.beginPath()
      ctx.moveTo(px + 3, py + padE)
      ctx.lineTo(px + 3, py + ui.tileSize - padE)
      ctx.stroke()
    }
    ctx.restore()
  }

  if (!isPreview && b.type !== 'placeholder' && b.missing?.length) {
    ctx.save()
    const size = Math.max(10, ui.tileSize * 0.4)
    ctx.fillStyle = '#ffb54b'
    ctx.fillRect(px + 1, py + 1, size, size)
    ctx.fillStyle = '#302c29'
    ctx.font = 'bold ' + Math.floor(size * 0.85) + 'px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('?', px + 1 + size / 2, py + 1 + size / 2)
    ctx.restore()
  }
  if (!isPreview && isConsumerMachine(b.type) && (!b.powered || b.powerRatio < 0.99)) {
    ctx.fillStyle = !b.powered ? 'rgba(239, 68, 68, 0.92)' : 'rgba(245, 158, 11, 0.92)'
    ctx.beginPath()
    ctx.arc(px + ui.tileSize - 7, py + 7, 5.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.font = '800 8px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('ϟ', px + ui.tileSize - 7, py + 7.5)
  }
}
