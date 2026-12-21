import {
  AMBIENT_TEMP,
  BOTTLER_GAS_SL,
  BOTTLER_LIQ_L,
  CHAMBER_MOD_ROLES,
  DX,
  DY,
  INTAKE_BASE_RPM,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
  PIPE_CAP_L,
  STORAGE_CAP,
  TANK_CAP_L,
  TANK_MOD_ROLES,
} from '@/data/balance'
import { COAL_BURN_TIME } from '@/data/buildings'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { ctx, drawRoundedRect } from '@/rendering/surface'
import { drawArrow, drawItem } from '@/rendering/items'
import {
  ensureFluidsMap,
  getFluidMapKind,
  getFluidTotal,
  getGasCapSL,
  getGasTotal,
  getLiquidTotal,
  getPrimaryFluidKey,
} from '@/simulation/fluid/properties'
import { game } from '@/app/session'
import { getBridgeAxisInfo } from '@/buildings/connections'
import { getBuildingSprite } from '@/rendering/sprites'
import {
  getChamberHost,
  isChamberDirFuelIn,
  isChamberDirGasOut,
  isChamberDirSolidOut,
} from '@/buildings/chambers'
import { getEffectiveStorageOutMask } from '@/buildings/storage'
import { getGasSepOutMask, getPortFilterList } from '@/buildings/ports'
import { isPortClosed } from '@/buildings/masks'
import { getSubstanceInfo } from '@/ui/ports/drawer'
import { getTankHost, isTank } from '@/buildings/tanks'
import { inBounds } from '@/world/grid'
import { isConsumerMachine, isThermalChamber } from '@/buildings/kinds'
import { storageItemKey, storageItemTemp } from '@/buildings/items'
import { ui } from '@/ui/state'

export function drawMachineTile(x, y, b, isPreview = false) {
  const px = x * ui.tileSize
  const py = y * ui.tileSize
  const cx = px + ui.tileSize / 2
  const cy = py + ui.tileSize / 2

  if (b.type === 'pump') {
    drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 8)
    ctx.fillStyle = '#1e293b'
    ctx.fill()
    ctx.strokeStyle = '#7dd3fc'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = '#0284c7'
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.25, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#bae6fd'
    ctx.lineWidth = 1.4
    ctx.stroke()
    ctx.fillStyle = '#e0f2fe'
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.08, 0, Math.PI * 2)
    ctx.fill()
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.34,
      cy + DY[b.dir] * ui.tileSize * 0.34,
      b.dir,
      ui.tileSize * 0.14,
      '#fde047',
    )
  } else if (b.type === 'intake') {
    ctx.drawImage(getBuildingSprite('intake'), px, py, ui.tileSize, ui.tileSize)
    ctx.save()
    ctx.translate(cx, cy)
    const actualSp =
      typeof b.actualRpm === 'number'
        ? b.actualRpm / INTAKE_BASE_RPM
        : b.powered && b.powerRatio > 0
          ? b.speedMult || 1
          : 0
    const spin = actualSp > 0.02 && !isPreview ? game.runtime.beltAnimTime * 7.0 * actualSp : 0
    ctx.rotate(spin)
    ctx.fillStyle = b.powered && b.powerRatio > 0 ? '#67e8f9' : '#38bdf8'
    for (let k = 0; k < 3; k++) {
      ctx.save()
      ctx.rotate((k * Math.PI * 2) / 3)
      ctx.beginPath()
      ctx.ellipse(0, -ui.tileSize * 0.135, ui.tileSize * 0.055, ui.tileSize * 0.125, 0.25, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    ctx.fillStyle = '#cffafe'
    ctx.beginPath()
    ctx.arc(0, 0, ui.tileSize * 0.075, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#0e7490'
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.restore()
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.34,
      cy + DY[b.dir] * ui.tileSize * 0.34,
      b.dir,
      ui.tileSize * 0.14,
      '#fde047',
    )
    if (b.blowingEnv && b.powered && b.powerRatio > 0 && !isPreview) {
      ctx.save()
      ctx.strokeStyle = 'rgba(103, 232, 249, 0.6)'
      ctx.lineWidth = 1.6
      for (let k = 0; k < 3; k++) {
        const phase = (game.runtime.beltAnimTime * 2.2 + k * 0.33) % 1
        const dist = ui.tileSize * (0.45 + phase * 2.4)
        const wx = cx + DX[b.dir] * dist
        const wy = cy + DY[b.dir] * dist
        const perpX = -DY[b.dir]
        const perpY = DX[b.dir]
        const off = (k - 1) * ui.tileSize * 0.16
        ctx.beginPath()
        ctx.moveTo(wx + perpX * off - DX[b.dir] * 5, wy + perpY * off - DY[b.dir] * 5)
        ctx.lineTo(wx + perpX * off + DX[b.dir] * 5, wy + perpY * off + DY[b.dir] * 5)
        ctx.stroke()
      }
      ctx.restore()
    }
  } else if (b.type === 'valve') {
    const half = ui.tileSize / 2 + 0.6
    ctx.save()
    ctx.lineCap = 'butt'
    ctx.strokeStyle = '#64748b'
    ctx.lineWidth = ui.tileSize * 0.38
    ctx.beginPath()
    ctx.moveTo(cx - DX[b.dir] * half, cy - DY[b.dir] * half)
    ctx.lineTo(cx + DX[b.dir] * half, cy + DY[b.dir] * half)
    ctx.stroke()
    ctx.strokeStyle = '#0f172a'
    ctx.lineWidth = ui.tileSize * 0.22
    ctx.beginPath()
    ctx.moveTo(cx - DX[b.dir] * half, cy - DY[b.dir] * half)
    ctx.lineTo(cx + DX[b.dir] * half, cy + DY[b.dir] * half)
    ctx.stroke()
    if (b.fluidType && b.volL > 0.05) {
      const fDef = FLUIDS[b.fluidType] || FLUIDS.water
      ctx.strokeStyle = fDef.color
      ctx.globalAlpha = 0.45 + Math.min(1, b.volL / PIPE_CAP_L) * 0.55
      ctx.lineWidth = ui.tileSize * 0.18
      ctx.beginPath()
      ctx.moveTo(cx - DX[b.dir] * half, cy - DY[b.dir] * half)
      ctx.lineTo(cx + DX[b.dir] * half, cy + DY[b.dir] * half)
      ctx.stroke()
      ctx.globalAlpha = 1
    }
    ctx.fillStyle = b.open ? '#0f766e' : '#7f1d1d'
    ctx.strokeStyle = b.open ? '#2dd4bf' : '#f87171'
    ctx.lineWidth = 1.8
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.28, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    if (b.open) {
      drawArrow(cx, cy, b.dir, ui.tileSize * 0.15, '#e0f2fe')
    } else {
      ctx.strokeStyle = '#fecaca'
      ctx.lineWidth = 2.2
      ctx.beginPath()
      ctx.moveTo(cx - 5, cy - 5)
      ctx.lineTo(cx + 5, cy + 5)
      ctx.moveTo(cx + 5, cy - 5)
      ctx.lineTo(cx - 5, cy + 5)
      ctx.stroke()
    }
    ctx.restore()
  } else if (b.type === 'tank_ext') {
    const host = isPreview ? null : getTankHost(game, x, y)
    const isHP = host && host.b.type === 'hp_tank'
    const rObj = TANK_MOD_ROLES.find((m) => m.id === (b.modRole || 'cap')) || TANK_MOD_ROLES[0]
    drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7)
    ctx.fillStyle = isHP ? '#292012' : '#182438'
    ctx.fill()
    ctx.strokeStyle = host ? rObj.color : '#64748b'
    ctx.lineWidth = isHP ? 2.1 : 1.7
    ctx.stroke()
    // Seamless internal bridges to adjacent tank / tank_ext
    if (!isPreview) {
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d],
          ny = y + DY[d]
        if (!inBounds(nx, ny)) continue
        const nb = game.world.grid[ny][nx]
        if (nb && (isTank(nb.type) || nb.type === 'tank_ext')) {
          ctx.fillStyle = isHP ? '#292012' : '#182438'
          if (d === 0) ctx.fillRect(px + 6, py - 2, ui.tileSize - 12, 6)
          if (d === 1) ctx.fillRect(px + ui.tileSize - 4, py + 6, 6, ui.tileSize - 12)
          if (d === 2) ctx.fillRect(px + 6, py + ui.tileSize - 4, ui.tileSize - 12, 6)
          if (d === 3) ctx.fillRect(px - 2, py + 6, 6, ui.tileSize - 12)
        } else if (!isPortClosed(b, d) && ((b.topPortMask || 0) & (1 << d)) !== 0) {
          const ex = cx + DX[d] * (ui.tileSize * 0.43)
          const ey = cy + DY[d] * (ui.tileSize * 0.43)
          ctx.fillStyle = '#38bdf8'
          ctx.beginPath()
          ctx.arc(ex, ey, 2.7, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }
    ctx.fillStyle = host ? rObj.color : '#94a3b8'
    ctx.font = '800 9px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(rObj.id === 'insulate' ? '承压' : rObj.id === 'stir' ? '搅拌' : '扩罐', cx, cy)
  } else if (b.type === 'tank' || b.type === 'hp_tank') {
    const isHP = b.type === 'hp_tank'
    ctx.drawImage(getBuildingSprite(b.type), px, py, ui.tileSize, ui.tileSize)
    const gx = px + ui.tileSize * 0.19,
      gy = py + ui.tileSize * 0.16,
      gw = ui.tileSize * 0.62,
      gh = ui.tileSize * 0.68
    const liqL = getLiquidTotal(b.fluids)
    const gasSL = getGasTotal(b.fluids)
    ctx.save()
    drawRoundedRect(gx, gy, gw, gh, 4)
    ctx.clip()
    if (gasSL > 0.1) {
      const gKey =
        Object.keys(b.fluids || {}).find((k) => FLUIDS[k] && FLUIDS[k].kind === 'gas' && b.fluids[k] > 0.1) ||
        'steam'
      const gDef = FLUIDS[gKey] || FLUIDS.steam
      const gFill = Math.min(1, gasSL / Math.max(1, getGasCapSL(b.type)))
      ctx.fillStyle = gDef.color
      ctx.globalAlpha = 0.18 + gFill * 0.45
      ctx.fillRect(gx, gy, gw, gh)
    }
    if (liqL > 0.1) {
      const lKey =
        Object.keys(b.fluids || {}).find(
          (k) => FLUIDS[k] && FLUIDS[k].kind === 'liquid' && b.fluids[k] > 0.1,
        ) || 'water'
      const lDef = FLUIDS[lKey] || FLUIDS.water
      const lFill = Math.min(1, liqL / TANK_CAP_L)
      const fh = Math.max(3, gh * lFill)
      ctx.fillStyle = lDef.color
      ctx.globalAlpha = 0.86
      ctx.fillRect(gx, gy + gh - fh, gw, fh)
    }
    const tileAllSolids = [...(b.outputQueue || []), ...(b.solids || [])]
    if (tileAllSolids.length > 0) {
      ctx.globalAlpha = 0.95
      const showS = tileAllSolids.slice(0, 6)
      for (let si = 0; si < showS.length; si++) {
        const sDef = ITEMS[showS[si].type]
        if (!sDef) continue
        ctx.fillStyle = sDef.color || '#cbd5e1'
        ctx.beginPath()
        ctx.arc(
          gx + 5 + (si % 3) * ((gw - 10) / 2),
          gy + gh - 4 - Math.floor(si / 3) * 5,
          2.3,
          0,
          Math.PI * 2,
        )
        ctx.fill()
      }
    }
    ctx.restore()
    if (b.ventOpen) {
      ctx.strokeStyle = b.ventingNow ? '#38bdf8' : '#7dd3fc'
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.moveTo(px + 8, py + 2)
      ctx.lineTo(px + ui.tileSize - 8, py + 2)
      ctx.stroke()
    }
    for (let d = 0; d < 4; d++) {
      if (!isPortClosed(b, d) && ((b.topPortMask || 0) & (1 << d)) !== 0) {
        const ex = cx + DX[d] * (ui.tileSize * 0.43)
        const ey = cy + DY[d] * (ui.tileSize * 0.43)
        ctx.fillStyle = '#38bdf8'
        ctx.beginPath()
        ctx.arc(ex, ey, 2.7, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    if (isHP) {
      ctx.fillStyle = '#fbbf24'
      ctx.font = '800 8px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('HP', cx, cy)
    }
  } else if (b.type === 'compressor') {
    ctx.drawImage(getBuildingSprite('compressor'), px, py, ui.tileSize, ui.tileSize)
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.34,
      cy + DY[b.dir] * ui.tileSize * 0.34,
      b.dir,
      ui.tileSize * 0.15,
      '#fbbf24',
    )
    ctx.fillStyle = '#fde68a'
    ctx.font = '800 9px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('压', cx, cy)
  } else if (b.type === 'regulator') {
    ctx.drawImage(getBuildingSprite('regulator'), px, py, ui.tileSize, ui.tileSize)
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.34,
      cy + DY[b.dir] * ui.tileSize * 0.34,
      b.dir,
      ui.tileSize * 0.15,
      '#38bdf8',
    )
    ctx.fillStyle = (b.genKW || 0) > 0 ? '#6ee7b7' : '#cbd5e1'
    ctx.font = '800 11px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('⚡', cx, cy)
  } else if (b.type === 'cell') {
    const gen = b.genKW || 0
    ctx.drawImage(getBuildingSprite('cell'), px, py, ui.tileSize, ui.tileSize)
    const elTot = getFluidTotal(b.electrolyte || {})
    const elKey = getPrimaryFluidKey(b.electrolyte || {}) || 'h2so4'
    if (elTot > 0.02) {
      const frac = Math.min(1, elTot / 20)
      const winH = ui.tileSize * 0.44
      const fillH = Math.max(ui.tileSize * 0.08, winH * frac)
      ctx.fillStyle = elKey === 'h2so4' ? 'rgba(163, 230, 53, 0.55)' : 'rgba(56, 189, 248, 0.55)'
      ctx.fillRect(px + ui.tileSize * 0.24, py + ui.tileSize * 0.72 - fillH, ui.tileSize * 0.52, fillH)
    }
    const anT = b.anode && b.anode.length > 0 ? b.anode[0].type : null
    const caT = b.cathode && b.cathode.length > 0 ? b.cathode[0].type : null
    ctx.fillStyle =
      anT === 'lead_ingot' ? '#818cf8' : anT === 'pbso4' ? '#e2e8f0' : anT ? '#cbd5e1' : '#334155'
    ctx.fillRect(px + ui.tileSize * 0.28, py + ui.tileSize * 0.3, ui.tileSize * 0.1, ui.tileSize * 0.38)
    ctx.fillStyle = caT === 'pbo2' ? '#9a3412' : caT === 'pbso4' ? '#e2e8f0' : caT ? '#f59e0b' : '#334155'
    ctx.fillRect(px + ui.tileSize * 0.62, py + ui.tileSize * 0.3, ui.tileSize * 0.1, ui.tileSize * 0.38)
    const chKW = b.chargeKW || 0
    if (gen > 0 || chKW > 0) {
      ctx.save()
      ctx.globalAlpha = 0.75 + 0.25 * Math.sin(game.runtime.beltAnimTime * 7)
      ctx.fillStyle = chKW > 0 ? '#38bdf8' : '#fde047'
      ctx.font = `700 ${Math.max(10, Math.round(ui.tileSize * 0.3))}px sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(chKW > 0 ? '🔌' : '⚡', cx, cy + ui.tileSize * 0.02)
      ctx.restore()
    }
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.36,
      cy + DY[b.dir] * ui.tileSize * 0.36,
      b.dir,
      ui.tileSize * 0.13,
      '#a3e635',
    )
  } else if (b.type === 'turbine') {
    const gen = b.genKW || 0
    ctx.drawImage(getBuildingSprite('turbine'), px, py, ui.tileSize, ui.tileSize)
    if (gen > 0) {
      ctx.save()
      ctx.globalAlpha = 0.22 + 0.14 * Math.sin(game.runtime.beltAnimTime * 6)
      ctx.fillStyle = '#34d399'
      ctx.beginPath()
      ctx.arc(cx, cy, ui.tileSize * 0.28, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    ctx.save()
    ctx.translate(cx, cy)
    const spin = gen > 0 && !isPreview ? game.runtime.beltAnimTime * (4 + Math.min(12, gen * 0.1)) : 0
    ctx.rotate(spin)
    ctx.strokeStyle = gen > 0 ? '#6ee7b7' : '#94a3b8'
    ctx.lineWidth = 2.0
    for (let k = 0; k < 4; k++) {
      const ang = (k * Math.PI) / 2
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(Math.cos(ang) * ui.tileSize * 0.24, Math.sin(ang) * ui.tileSize * 0.24)
      ctx.stroke()
    }
    ctx.fillStyle = gen > 0 ? '#fde047' : '#cbd5e1'
    ctx.beginPath()
    ctx.arc(0, 0, ui.tileSize * 0.08, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.34,
      cy + DY[b.dir] * ui.tileSize * 0.34,
      b.dir,
      ui.tileSize * 0.14,
      '#38bdf8',
    )
  } else if (b.type === 'hydro_turbine') {
    const gen = b.genKW || 0
    ctx.drawImage(getBuildingSprite('hydro_turbine'), px, py, ui.tileSize, ui.tileSize)
    if (gen > 0) {
      ctx.save()
      ctx.globalAlpha = 0.22 + 0.14 * Math.sin(game.runtime.beltAnimTime * 5.5)
      ctx.fillStyle = '#38bdf8'
      ctx.beginPath()
      ctx.arc(cx, cy, ui.tileSize * 0.28, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    ctx.save()
    ctx.translate(cx, cy)
    const spin = gen > 0 && !isPreview ? game.runtime.beltAnimTime * (3.5 + Math.min(10, gen * 0.12)) : 0
    ctx.rotate(spin)
    ctx.strokeStyle = gen > 0 ? '#7dd3fc' : '#64748b'
    ctx.lineWidth = 2.2
    for (let k = 0; k < 6; k++) {
      const ang = (k * Math.PI) / 3
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.lineTo(Math.cos(ang) * ui.tileSize * 0.24, Math.sin(ang) * ui.tileSize * 0.24)
      ctx.stroke()
    }
    ctx.fillStyle = gen > 0 ? '#fde047' : '#bae6fd'
    ctx.beginPath()
    ctx.arc(0, 0, ui.tileSize * 0.08, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.34,
      cy + DY[b.dir] * ui.tileSize * 0.34,
      b.dir,
      ui.tileSize * 0.14,
      '#38bdf8',
    )
  } else if (b.type === 'heat_exchanger') {
    const tC = typeof b.temp === 'number' ? b.temp : AMBIENT_TEMP
    ctx.drawImage(getBuildingSprite('heat_exchanger'), px, py, ui.tileSize, ui.tileSize)
    ctx.strokeStyle = tC >= 450 ? '#fb923c' : tC >= 120 ? '#fbbf24' : '#d97706'
    ctx.lineWidth = 1.7
    for (let k = -1; k <= 1; k++) {
      ctx.beginPath()
      ctx.moveTo(px + 7, cy + k * 6)
      ctx.lineTo(px + ui.tileSize - 7, cy + k * 6)
      ctx.stroke()
    }
    // Fixed 4-way thermal port copper nubs
    ctx.fillStyle = tC >= 300 ? '#fb923c' : '#ea580c'
    for (let d = 0; d < 4; d++) {
      const ex = cx + DX[d] * (ui.tileSize * 0.44)
      const ey = cy + DY[d] * (ui.tileSize * 0.44)
      ctx.beginPath()
      ctx.arc(ex, ey, 2.5, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (b.type === 'gas_sep') {
    ctx.drawImage(getBuildingSprite('gas_sep'), px, py, ui.tileSize, ui.tileSize)
    const gsOutMask = getGasSepOutMask(b)
    let firstFltGas = null
    for (let d = 0; d < 4; d++) {
      if (isPortClosed(b, d) || (gsOutMask & (1 << d)) === 0) continue
      const flt = getPortFilterList(b, d).filter((k) => FLUIDS[k]?.kind === 'gas')
      if (flt.length > 0 && !firstFltGas) firstFltGas = flt[0]
      drawArrow(
        cx + DX[d] * ui.tileSize * 0.34,
        cy + DY[d] * ui.tileSize * 0.34,
        d,
        ui.tileSize * (flt.length > 0 ? 0.14 : 0.12),
        flt.length > 0 ? '#c084fc' : '#94a3b8',
      )
    }
    ctx.fillStyle = '#e9d5ff'
    ctx.font = '800 9px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const gLbl = (firstFltGas && FLUIDS[firstFltGas] && FLUIDS[firstFltGas].formula) || '气分'
    ctx.fillText(gLbl.replace('(g)', ''), cx, cy)
  } else if (b.type === 'electrolyzer') {
    ctx.drawImage(getBuildingSprite('electrolyzer'), px, py, ui.tileSize, ui.tileSize)
    if (b.working && !isPreview) {
      ctx.save()
      ctx.fillStyle = '#a78bfa'
      const by = py + ui.tileSize * 0.65 - ((game.runtime.beltAnimTime * 18) % (ui.tileSize * 0.35))
      ctx.beginPath()
      ctx.arc(px + ui.tileSize * 0.36, by, 1.8, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#38bdf8'
      ctx.beginPath()
      ctx.arc(px + ui.tileSize * 0.64, by, 1.8, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    const hDir = typeof b.h2OutDir === 'number' ? b.h2OutDir : b.dir
    const oDir = typeof b.o2OutDir === 'number' ? b.o2OutDir : (b.dir + 1) % 4
    if (hDir >= 0 && !isPortClosed(b, hDir))
      drawArrow(
        cx + DX[hDir] * ui.tileSize * 0.34,
        cy + DY[hDir] * ui.tileSize * 0.34,
        hDir,
        ui.tileSize * 0.14,
        '#f472b6',
      )
    if (oDir >= 0 && !isPortClosed(b, oDir))
      drawArrow(
        cx + DX[oDir] * ui.tileSize * 0.34,
        cy + DY[oDir] * ui.tileSize * 0.34,
        oDir,
        ui.tileSize * 0.13,
        '#22d3ee',
      )
    ctx.fillStyle = b.working ? '#fde047' : '#bae6fd'
    ctx.font = '800 9px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('H₂O⚡', cx, cy)
  } else if (b.type === 'steam_trap') {
    ctx.drawImage(getBuildingSprite('steam_trap'), px, py, ui.tileSize, ui.tileSize)
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.33,
      cy + DY[b.dir] * ui.tileSize * 0.33,
      b.dir,
      ui.tileSize * 0.14,
      '#38bdf8',
    )
    ctx.fillStyle = '#bae6fd'
    ctx.font = '800 9px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('疏水', cx, cy)
  } else if (b.type === 'vent') {
    ctx.drawImage(getBuildingSprite('vent'), px, py, ui.tileSize, ui.tileSize)
    if (b.venting && !isPreview) {
      ctx.save()
      const p = (game.runtime.beltAnimTime * 1.4) % 1
      ctx.strokeStyle = `rgba(226, 232, 240, ${(0.55 * (1 - p)).toFixed(2)})`
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(cx, cy, ui.tileSize * (0.14 + p * 0.28), 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
    }
    ctx.strokeStyle = '#94a3b8'
    ctx.lineWidth = 1.4
    for (let k = -1; k <= 1; k++) {
      ctx.beginPath()
      ctx.moveTo(cx - ui.tileSize * 0.2, cy + k * 4.5)
      ctx.lineTo(cx + ui.tileSize * 0.2, cy + k * 4.5)
      ctx.stroke()
    }
    if (b.venting) {
      const lift = (game.runtime.beltAnimTime * 12) % 8
      ctx.fillStyle = 'rgba(226, 232, 240, 0.45)'
      ctx.beginPath()
      ctx.arc(cx, cy - 4 - lift, 3.5, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (b.type === 'packer') {
    const isUnpack = b.mode === 'unpack'
    drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7)
    ctx.fillStyle = isUnpack ? '#1e293b' : '#292218'
    ctx.fill()
    ctx.strokeStyle = isUnpack ? '#38bdf8' : '#f59e0b'
    ctx.lineWidth = 2
    ctx.stroke()
    // Inner crate press frame
    drawRoundedRect(px + ui.tileSize * 0.2, py + ui.tileSize * 0.2, ui.tileSize * 0.6, ui.tileSize * 0.52, 4)
    ctx.fillStyle = isUnpack ? '#0c4a6e' : '#78350f'
    ctx.fill()
    ctx.strokeStyle = isUnpack ? '#7dd3fc' : '#fbbf24'
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.fillStyle = '#f8fafc'
    ctx.font = `700 ${Math.max(9, Math.round(ui.tileSize * 0.25))}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const cnt = isUnpack ? (b.outQueue ? b.outQueue.length : 0) : b.buf ? b.buf.length : 0
    ctx.fillText(isUnpack ? `拆${cnt > 0 ? cnt : ''}` : `包${cnt}`, cx, cy - ui.tileSize * 0.04)
    // Progress bar along bottom
    const barW = ui.tileSize * 0.64
    const bx = cx - barW / 2,
      by = py + ui.tileSize * 0.77
    ctx.fillStyle = 'rgba(15,23,42,0.85)'
    ctx.fillRect(bx, by, barW, 4)
    let fillR = 0
    if (isUnpack) fillR = Math.min(1, cnt / PACKER_MAX_ITEMS)
    else if (b.packPolicy === 'timer')
      fillR =
        cnt > 0
          ? Math.min(1, (b.packTimer || 0) / Math.max(0.5, b.packIntervalSec || PACKER_DEFAULT_INTERVAL))
          : 0
    else fillR = Math.min(1, cnt / Math.max(1, b.packTargetCount || PACKER_DEFAULT_COUNT))
    ctx.fillStyle = isUnpack ? '#38bdf8' : b.packPolicy === 'timer' ? '#fbbf24' : '#34d399'
    ctx.fillRect(bx, by, barW * fillR, 4)
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.36,
      cy + DY[b.dir] * ui.tileSize * 0.36,
      b.dir,
      ui.tileSize * 0.14,
      isUnpack ? '#7dd3fc' : '#fde047',
    )
  } else if (b.type === 'bottler') {
    const isEmpty = b.mode === 'empty'
    drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7)
    ctx.fillStyle = isEmpty ? '#1b2638' : '#132a36'
    ctx.fill()
    ctx.strokeStyle = isEmpty ? '#a78bfa' : '#22d3ee'
    ctx.lineWidth = 2
    ctx.stroke()
    const fMap = ensureFluidsMap(b)
    const fTot = getFluidTotal(fMap)
    const fKind = fTot > 0.005 ? getFluidMapKind(fMap) : null
    const cap = fKind === 'gas' ? BOTTLER_GAS_SL : BOTTLER_LIQ_L
    const fillR = fKind ? Math.min(1, fTot / cap) : 0
    const pCol =
      b.fluidType && FLUIDS[b.fluidType] ? FLUIDS[b.fluidType].color : isEmpty ? '#c084fc' : '#38bdf8'
    // Cylinder chamber gauge
    const cw = ui.tileSize * 0.44,
      ch = ui.tileSize * 0.5
    drawRoundedRect(cx - cw / 2, cy - ch / 2 - ui.tileSize * 0.04, cw, ch, 4)
    ctx.fillStyle = '#0f172a'
    ctx.fill()
    if (fillR > 0.01) {
      ctx.fillStyle = pCol
      const fh = ch * fillR
      ctx.fillRect(cx - cw / 2 + 2, cy + ch / 2 - ui.tileSize * 0.04 - fh, cw - 4, fh)
    }
    ctx.strokeStyle = '#94a3b8'
    ctx.lineWidth = 1.2
    drawRoundedRect(cx - cw / 2, cy - ch / 2 - ui.tileSize * 0.04, cw, ch, 4)
    ctx.stroke()
    ctx.fillStyle = '#f8fafc'
    ctx.font = `700 ${Math.max(8, Math.round(ui.tileSize * 0.22))}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(isEmpty ? '卸罐' : '灌装', cx, cy + ui.tileSize * 0.3)
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.36,
      cy + DY[b.dir] * ui.tileSize * 0.36,
      b.dir,
      ui.tileSize * 0.14,
      isEmpty ? '#c084fc' : '#fde047',
    )
  } else if (b.type === 'storage') {
    ctx.drawImage(getBuildingSprite('storage'), px, py, ui.tileSize, ui.tileSize)

    // Inner crate recess
    drawRoundedRect(px + 5, py + 5, ui.tileSize - 10, ui.tileSize - 10, 4)
    ctx.fillStyle = '#1c1917'
    ctx.fill()

    // Output arrows on all enabled output sides
    const effOut = isPreview ? 1 << (b.dir & 3) : getEffectiveStorageOutMask(game, x, y, b)
    for (let d = 0; d < 4; d++) {
      if (effOut & (1 << d)) {
        drawArrow(
          cx + DX[d] * ui.tileSize * 0.35,
          cy + DY[d] * ui.tileSize * 0.35,
          d,
          ui.tileSize * 0.13,
          b.outPaused ? '#64748b' : '#fbbf24',
        )
      }
    }

    // Show icon of stored item if non-empty, else subtle crate cross
    if (b.items && b.items.length > 0) {
      drawItem(
        cx,
        cy - 1,
        storageItemKey(b.items[0]),
        0.72,
        storageItemTemp(b.items[0]),
        b.items[0]?.mat || null,
      )
    } else {
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.moveTo(px + 9, py + 9)
      ctx.lineTo(px + ui.tileSize - 9, py + ui.tileSize - 9)
      ctx.moveTo(px + ui.tileSize - 9, py + 9)
      ctx.lineTo(px + 9, py + ui.tileSize - 9)
      ctx.stroke()
    }

    // Capacity fill bar at bottom
    if (b.items && b.items.length > 0) {
      const fillRatio = Math.min(1, b.items.length / STORAGE_CAP)
      ctx.fillStyle = fillRatio >= 0.99 ? '#f87171' : fillRatio >= 0.75 ? '#fbbf24' : '#38bdf8'
      ctx.fillRect(px + 5, py + ui.tileSize - 6, (ui.tileSize - 10) * fillRatio, 3)
    }
  } else if (b.type === 'merger') {
    drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 6)
    ctx.fillStyle = '#134e4a'
    ctx.fill()
    ctx.strokeStyle = '#2dd4bf'
    ctx.lineWidth = 1.6
    ctx.stroke()
    // Output arrow at front
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.24,
      cy + DY[b.dir] * ui.tileSize * 0.24,
      b.dir,
      ui.tileSize * 0.17,
      '#99f6e4',
    )
    // 3 input chevrons pointing inward
    const inDirs = [(b.dir + 3) % 4, (b.dir + 2) % 4, (b.dir + 1) % 4]
    for (const idir of inDirs) {
      drawArrow(
        cx + DX[idir] * ui.tileSize * 0.27,
        cy + DY[idir] * ui.tileSize * 0.27,
        (idir + 2) % 4,
        ui.tileSize * 0.1,
        '#5eead4',
      )
    }
  } else if (b.type === 'bridge') {
    const ns = isPreview ? { mode: 'empty', color: '#60a5fa' } : getBridgeAxisInfo(game, x, y, 0)
    const ew = isPreview ? { mode: 'empty', color: '#38bdf8' } : getBridgeAxisInfo(game, x, y, 1)
    // Base junction pad
    drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 6)
    ctx.fillStyle = '#131d2f'
    ctx.fill()
    ctx.strokeStyle = '#475569'
    ctx.lineWidth = 1.4
    ctx.stroke()

    // Underpass: East-West (horizontal) channel
    const hH = ui.tileSize * 0.28
    ctx.fillStyle = ew.mode === 'empty' || ew.mode === 'open' ? '#1e293b' : '#0f172a'
    ctx.fillRect(px + 2, cy - hH / 2, ui.tileSize - 4, hH)
    ctx.strokeStyle = ew.color
    ctx.lineWidth = ew.mode === 'high' ? 2.4 : 1.8
    ctx.beginPath()
    ctx.moveTo(px + 2, cy - hH / 2)
    ctx.lineTo(px + ui.tileSize - 2, cy - hH / 2)
    ctx.moveTo(px + 2, cy + hH / 2)
    ctx.lineTo(px + ui.tileSize - 2, cy + hH / 2)
    ctx.stroke()
    if (ew.mode === 'low' || ew.mode === 'high') {
      ctx.fillStyle = ew.color
      ctx.globalAlpha = b.ewPulse > 0 ? 0.72 : 0.35
      ctx.fillRect(px + 3, cy - hH * 0.32, ui.tileSize - 6, hH * 0.64)
      ctx.globalAlpha = 1
    } else if (ew.mode === 'belt' && b.ewPulse > 0) {
      ctx.fillStyle = b.ewColor || '#60a5fa'
      ctx.beginPath()
      ctx.arc(cx, cy, 3.2, 0, Math.PI * 2)
      ctx.fill()
    }

    // Overpass: North-South (vertical) bridge deck with dark shadow gap
    const vW = ui.tileSize * 0.34
    ctx.fillStyle = '#090f1c'
    ctx.fillRect(cx - vW / 2 - 2, py + 1, vW + 4, ui.tileSize - 2)
    ctx.fillStyle = ns.mode === 'empty' || ns.mode === 'open' ? '#243249' : '#162238'
    ctx.fillRect(cx - vW / 2, py + 2, vW, ui.tileSize - 4)
    ctx.strokeStyle = ns.color
    ctx.lineWidth = ns.mode === 'high' ? 2.4 : 1.8
    ctx.beginPath()
    ctx.moveTo(cx - vW / 2, py + 2)
    ctx.lineTo(cx - vW / 2, py + ui.tileSize - 2)
    ctx.moveTo(cx + vW / 2, py + 2)
    ctx.lineTo(cx + vW / 2, py + ui.tileSize - 2)
    ctx.stroke()
    if (ns.mode === 'low' || ns.mode === 'high') {
      ctx.fillStyle = ns.color
      ctx.globalAlpha = b.nsPulse > 0 ? 0.78 : 0.42
      ctx.fillRect(cx - vW * 0.3, py + 3, vW * 0.6, ui.tileSize - 6)
      ctx.globalAlpha = 1
    } else if (ns.mode === 'belt' && b.nsPulse > 0) {
      ctx.fillStyle = b.nsColor || '#60a5fa'
      ctx.beginPath()
      ctx.arc(cx, cy, 3.2, 0, Math.PI * 2)
      ctx.fill()
    }

    // Subtle cross overpass arch rails in center
    ctx.strokeStyle = '#94a3b8'
    ctx.lineWidth = 1
    ctx.strokeRect(cx - vW / 2, cy - hH / 2, vW, hH)
    if (ns.mode === 'mismatch' || ew.mode === 'mismatch') {
      ctx.fillStyle = '#ef4444'
      ctx.beginPath()
      ctx.arc(cx, cy, 3.6, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (b.type === 'splitter') {
    drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 6)
    ctx.fillStyle = '#312e81'
    ctx.fill()
    ctx.strokeStyle = '#818cf8'
    ctx.lineWidth = 1.6
    ctx.stroke()
    drawArrow(cx, cy, b.dir, ui.tileSize * 0.19, '#e0e7ff')
    drawArrow(
      cx + DX[(b.dir + 1) % 4] * ui.tileSize * 0.26,
      cy + DY[(b.dir + 1) % 4] * ui.tileSize * 0.26,
      (b.dir + 1) % 4,
      ui.tileSize * 0.12,
      '#a5b4fc',
    )
    drawArrow(
      cx + DX[(b.dir + 3) % 4] * ui.tileSize * 0.26,
      cy + DY[(b.dir + 3) % 4] * ui.tileSize * 0.26,
      (b.dir + 3) % 4,
      ui.tileSize * 0.12,
      '#a5b4fc',
    )
  } else if (b.type === 'miner') {
    ctx.drawImage(getBuildingSprite('miner'), px, py, ui.tileSize, ui.tileSize)
    // Drill circle
    ctx.fillStyle = '#0f172a'
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.22, 0, Math.PI * 2)
    ctx.fill()
    // Output port indicator
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.3,
      cy + DY[b.dir] * ui.tileSize * 0.3,
      b.dir,
      ui.tileSize * 0.14,
      '#fbbf24',
    )
  } else if (isThermalChamber(b.type)) {
    const isFurnace = b.type === 'furnace'
    const isBurning = isFurnace && (b.burnTimer || 0) > 0
    const tC = typeof b.chamberTemp === 'number' ? b.chamberTemp : AMBIENT_TEMP
    const isHot = tC >= 400
    const isVeryHot = tC >= 680
    ctx.drawImage(getBuildingSprite(b.type), px, py, ui.tileSize, ui.tileSize)
    drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7)
    ctx.fillStyle = 'rgba(0,0,0,0)'
    ctx.fill()
    ctx.strokeStyle =
      b.activeRuleId || isBurning ? '#f97316' : isHot ? '#d97706' : isFurnace ? '#9a3412' : '#64748b'
    ctx.lineWidth = 1.8
    ctx.stroke()
    // Chamber core (furnace shows warm brick flame diamond; electric chamber shows round coil core)
    ctx.fillStyle =
      b.activeRuleId || isBurning
        ? '#fb923c'
        : isVeryHot
          ? '#f97316'
          : isHot
            ? '#b45309'
            : isFurnace
              ? '#7c2d12'
              : '#475569'
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.2, 0, Math.PI * 2)
    ctx.fill()
    if (isFurnace) {
      ctx.fillStyle = isBurning ? '#fef08a' : '#fdba74'
      ctx.font = `800 ${Math.round(ui.tileSize * 0.26)}px sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('火', cx, cy + 0.5)
    }
    // Dual output arrows: hide arrow on any internal wall connected to a chamber_ext/smelter/furnace
    const isChamberWall = (dir) => {
      if (isPreview || dir < 0) return false
      const nx = x + DX[dir],
        ny = y + DY[dir]
      return (
        inBounds(nx, ny) &&
        game.world.grid[ny][nx] &&
        (isThermalChamber(game.world.grid[ny][nx].type) || game.world.grid[ny][nx].type === 'chamber_ext')
      )
    }
    for (let d = 0; d < 4; d++) {
      if (isPortClosed(b, d) || isChamberWall(d)) continue
      if (isChamberDirSolidOut(b, d)) {
        drawArrow(
          cx + DX[d] * ui.tileSize * 0.33,
          cy + DY[d] * ui.tileSize * 0.33,
          d,
          ui.tileSize * 0.14,
          '#fbbf24',
        )
      } else if (isChamberDirGasOut(b, d)) {
        drawArrow(
          cx + DX[d] * ui.tileSize * 0.33,
          cy + DY[d] * ui.tileSize * 0.33,
          d,
          ui.tileSize * 0.12,
          '#a78bfa',
        )
      } else if (b.type === 'furnace' && isChamberDirFuelIn(b, d)) {
        drawArrow(
          cx + DX[d] * ui.tileSize * 0.34,
          cy + DY[d] * ui.tileSize * 0.34,
          (d + 2) % 4,
          ui.tileSize * 0.14,
          '#fb923c',
        )
      }
      const flt = getPortFilterList(b, d)
      if (flt.length > 0 && (isChamberDirSolidOut(b, d) || isChamberDirGasOut(b, d))) {
        const info = getSubstanceInfo(flt[0])
        ctx.beginPath()
        ctx.arc(cx + DX[d] * ui.tileSize * 0.43, cy + DY[d] * ui.tileSize * 0.43, 2.7, 0, Math.PI * 2)
        ctx.fillStyle = info.color
        ctx.fill()
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 0.8
        ctx.stroke()
      }
    }
    if (b.activeRuleId) {
      ctx.fillStyle = '#fb923c'
      ctx.fillRect(px + 5, py + ui.tileSize - 6, (ui.tileSize - 10) * Math.min(1, b.progress), 3)
    }
  } else if (b.type === 'chamber_ext') {
    const host = isPreview ? null : getChamberHost(game, x, y)
    const tC = host ? (host.b.chamberTemp ?? AMBIENT_TEMP) : AMBIENT_TEMP
    const role = CHAMBER_MOD_ROLES.find((m) => m.id === (b.modRole || 'port')) || CHAMBER_MOD_ROLES[0]
    // Draw seamless connector bridges to adjacent smelter/chamber_ext tiles
    if (!isPreview) {
      ctx.fillStyle = tC >= 400 ? '#3b180a' : '#232833'
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d],
          ny = y + DY[d]
        if (
          inBounds(nx, ny) &&
          game.world.grid[ny][nx] &&
          (isThermalChamber(game.world.grid[ny][nx].type) || game.world.grid[ny][nx].type === 'chamber_ext')
        ) {
          if (d === 0) ctx.fillRect(px + 5, py - 2, ui.tileSize - 10, 8)
          if (d === 1) ctx.fillRect(px + ui.tileSize - 6, py + 5, 8, ui.tileSize - 10)
          if (d === 2) ctx.fillRect(px + 5, py + ui.tileSize - 6, ui.tileSize - 10, 8)
          if (d === 3) ctx.fillRect(px - 2, py + 5, 8, ui.tileSize - 10)
        }
      }
    }
    drawRoundedRect(px + 3, py + 3, ui.tileSize - 6, ui.tileSize - 6, 6)
    ctx.fillStyle = tC >= 680 ? '#3b180a' : tC >= 400 ? '#33221a' : '#1e2532'
    ctx.fill()
    ctx.strokeStyle = host ? role.color : '#64748b'
    ctx.lineWidth = 1.7
    ctx.stroke()
    const isExtWall = (dir) => {
      if (isPreview || dir < 0) return false
      const nx = x + DX[dir],
        ny = y + DY[dir]
      return (
        inBounds(nx, ny) &&
        game.world.grid[ny][nx] &&
        (isThermalChamber(game.world.grid[ny][nx].type) || game.world.grid[ny][nx].type === 'chamber_ext')
      )
    }
    for (let d = 0; d < 4; d++) {
      if (isPortClosed(b, d) || isExtWall(d)) continue
      if (isChamberDirFuelIn(b, d)) {
        drawArrow(
          cx + DX[d] * ui.tileSize * 0.34,
          cy + DY[d] * ui.tileSize * 0.34,
          (d + 2) % 4,
          ui.tileSize * 0.14,
          '#fb923c',
        )
      } else if (isChamberDirSolidOut(b, d)) {
        drawArrow(
          cx + DX[d] * ui.tileSize * 0.33,
          cy + DY[d] * ui.tileSize * 0.33,
          d,
          ui.tileSize * 0.14,
          '#fbbf24',
        )
      } else if (isChamberDirGasOut(b, d)) {
        drawArrow(
          cx + DX[d] * ui.tileSize * 0.33,
          cy + DY[d] * ui.tileSize * 0.33,
          d,
          ui.tileSize * 0.12,
          '#a78bfa',
        )
      }
      const flt = getPortFilterList(b, d)
      if (flt.length > 0 && (isChamberDirSolidOut(b, d) || isChamberDirGasOut(b, d))) {
        const info = getSubstanceInfo(flt[0])
        ctx.beginPath()
        ctx.arc(cx + DX[d] * ui.tileSize * 0.43, cy + DY[d] * ui.tileSize * 0.43, 2.7, 0, Math.PI * 2)
        ctx.fillStyle = info.color
        ctx.fill()
        ctx.strokeStyle = '#ffffff'
        ctx.lineWidth = 0.8
        ctx.stroke()
      }
    }
    ctx.fillStyle = role.color
    ctx.font = '800 9px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(role.id === 'catalyst' ? '催化' : role.id === 'insulate' ? '保温' : '扩腔', cx, cy)
  } else if (b.type === 'caster') {
    ctx.drawImage(getBuildingSprite('caster'), px, py, ui.tileSize, ui.tileSize)
    if (b.crafting && !isPreview) {
      ctx.save()
      ctx.fillStyle = `rgba(251, 146, 60, ${(0.22 + 0.16 * Math.sin(game.runtime.beltAnimTime * 7)).toFixed(2)})`
      ctx.fillRect(px + ui.tileSize * 0.22, py + ui.tileSize * 0.22, ui.tileSize * 0.56, ui.tileSize * 0.56)
      ctx.restore()
    }
    drawItem(cx, cy, 'gear', 0.78, b.crafting ? 600 : AMBIENT_TEMP, b.activeMat || b.outputMat || null)
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.33,
      cy + DY[b.dir] * ui.tileSize * 0.33,
      b.dir,
      ui.tileSize * 0.14,
      '#fbbf24',
    )
    if (b.crafting) {
      ctx.fillStyle = '#fb923c'
      ctx.fillRect(px + 5, py + ui.tileSize - 6, (ui.tileSize - 10) * Math.min(1, b.progress), 3)
    }
  } else if (b.type === 'assembler') {
    ctx.drawImage(getBuildingSprite('assembler'), px, py, ui.tileSize, ui.tileSize)
    // Target recipe icon right on roof
    drawItem(cx, cy, b.recipe, 0.78)
    // Output arrow
    drawArrow(
      cx + DX[b.dir] * ui.tileSize * 0.33,
      cy + DY[b.dir] * ui.tileSize * 0.33,
      b.dir,
      ui.tileSize * 0.14,
      '#fbbf24',
    )
    if (b.crafting) {
      ctx.fillStyle = '#34d399'
      ctx.fillRect(px + 5, py + ui.tileSize - 6, (ui.tileSize - 10) * Math.min(1, b.progress), 3)
    }
  } else if (b.type === 'solar') {
    ctx.drawImage(getBuildingSprite('solar'), px, py, ui.tileSize, ui.tileSize)
    // Solar cells grid
    ctx.fillStyle = '#2563eb'
    const pad = 6
    const cw = (ui.tileSize - pad * 2 - 2) / 2
    const ch = (ui.tileSize - pad * 2 - 2) / 2
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 2; c++) {
        ctx.fillRect(px + pad + c * (cw + 2), py + pad + r * (ch + 2), cw, ch)
      }
    }
  } else if (b.type === 'coal_gen') {
    drawRoundedRect(px + 2, py + 2, ui.tileSize - 4, ui.tileSize - 4, 7)
    ctx.fillStyle = b.burning ? '#3f1d0b' : '#1f2937'
    ctx.fill()
    ctx.strokeStyle = b.burning ? '#f59e0b' : '#64748b'
    ctx.lineWidth = 1.8
    ctx.stroke()
    ctx.fillStyle = b.burning ? '#fbbf24' : '#475569'
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.22, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#0f172a'
    ctx.font = `800 ${Math.round(ui.tileSize * 0.28)}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('⚡', cx, cy + 0.5)
    if (b.burning) {
      ctx.fillStyle = '#fbbf24'
      ctx.fillRect(
        px + 5,
        py + ui.tileSize - 6,
        (ui.tileSize - 10) * Math.max(0, b.burnTimer / COAL_BURN_TIME),
        3,
      )
    }
  } else if (b.type === 'relay') {
    ctx.drawImage(getBuildingSprite('relay'), px, py, ui.tileSize, ui.tileSize)
    ctx.strokeStyle = '#7dd3fc'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.24, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = '#38bdf8'
    ctx.beginPath()
    ctx.arc(cx, cy, ui.tileSize * 0.1, 0, Math.PI * 2)
    ctx.fill()
  } else if (b.type === 'terminal') {
    ctx.drawImage(getBuildingSprite('terminal'), px, py, ui.tileSize, ui.tileSize)
    ctx.fillStyle = '#e0f2fe'
    ctx.font = `800 ${Math.round(ui.tileSize * 0.38)}px sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('⚡', cx, cy + 1)
  }

  // Unpowered / underpowered indicator badge on consumer machines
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

  if (!isPreview && isConsumerMachine(b.type) && (!b.powered || b.powerRatio < 0.99)) {
    ctx.fillStyle = !b.powered ? 'rgba(239, 68, 68, 0.92)' : 'rgba(245, 158, 11, 0.92)'
    ctx.beginPath()
    ctx.arc(px + ui.tileSize - 7, py + 7, 5.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.font = '800 8px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('⚡', px + ui.tileSize - 7, py + 7.5)
  }
}
