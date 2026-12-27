import { detail, FINE, OVERVIEW } from './detail'
import { joint } from '@/world/space/lines'
import { cellId, buildingAt, planarPortFree } from '@/world/space/geometry'
import { game as activeGame } from '@/app/session'
import { isChamberDirFuelIn, isChamberDirSolidOut } from '@/buildings/chambers'
import { getEndpointTransportKinds, resolveThroughBridge } from '@/buildings/connections'
import { isChamber } from '@/buildings/guards'
import { canHeatConductTarget } from '@/buildings/kinds'
import { isPortClosed } from '@/buildings/masks'
import { isHxFluidOpen } from '@/buildings/ports'
import { getTankHost } from '@/buildings/tanks'
import { DIRECTIONS, rotate } from '@/core/directions'
import type { Building, Direction, Located, Pipe } from '@/core/types/building'
import { AMBIENT_TEMP, DX, DY, PIPE_CAP_L } from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ctx as stage } from '@/rendering/surface'
import { getFluidMapKind, getGasCapSL, getPressureTier } from '@/simulation/fluid/properties'
import { ui } from '@/ui/state'
import { getBuildingAt, inBounds, isHub } from '@/world/grid'
type PipeCell = Located<Pipe> & { dirs: Direction[] }
type HeatCell = Located<Building<'heat_pipe'>> & { dirs: Direction[] }

// Outline each elbow and its arms as one silhouette. The same casing
// lights low/high pressure, insulated and heat pipes, including projections.
function casing(ctx: CanvasRenderingContext2D, cells: (PipeCell | HeatCell)[], width: number, color: string) {
  const t = ui.tileSize,
    half = t / 2
  const layer = (offset: number, fill: string, r: number) => {
    ctx.fillStyle = fill
    ctx.beginPath()
    for (const { x, y, dirs } of cells) {
      const u = x * t + half + offset,
        v = y * t + half + offset
      ctx.moveTo(u + r, v)
      ctx.arc(u, v, r, 0, Math.PI * 2)
      for (const d of dirs) {
        // Only offset the edge normal. The centre moves with the sleeve,
        // and the ends remain flush against their neighbour.
        if (d % 2) ctx.rect(d === 1 ? u : x * t - 0.5, v - r, half + 0.5 - DX[d] * offset, 2 * r)
        else ctx.rect(u - r, d === 2 ? v : y * t - 0.5, 2 * r, half + 0.5 - DY[d] * offset)
      }
    }
    ctx.fill()
  }
  ctx.save()
  if (detail.level >= FINE) {
    layer(1.65, '#111b2182', width / 2)
    layer(-0.76, '#fffbdfaf', width / 2)
  }
  layer(0, color, width / 2)
  ctx.restore()
}

export function drawPipes(
  visX0: number,
  visY0: number,
  visX1: number,
  visY1: number,
  game = activeGame,
  ctx = stage,
) {
  // Seamless Low-Pressure & High-Pressure fluid/gas pipes pass
  const pipeConnected = (x: number, y: number, tier: 'low' | 'high', d: Direction) => {
    const selfB = getBuildingAt(game, x, y)
    if (selfB && isPortClosed(selfB, d)) return false
    const id = cellId(x, y, game.world.level),
      s = game.world.space
    const link = joint(s, id, d)
    if (link !== undefined) {
      const target = buildingAt(game.world, link)
      return !!target && !isPortClosed(target, rotate(d, 2))
    }
    if (!planarPortFree(s, id, d)) return false
    const nx = x + DX[d]
    const ny = y + DY[d]
    if (!inBounds(nx, ny)) return false
    if (isHub(game, nx, ny)) return true
    const nb = getBuildingAt(game, nx, ny)
    if (!nb) return false
    if (nb.type === 'bridge') {
      const far = resolveThroughBridge(game, nx, ny, d)
      if (!far.b || !inBounds(far.x, far.y)) return false
      const farKinds = getEndpointTransportKinds(game, far.x, far.y, rotate(d, 2))
      return farKinds.has(tier)
    }
    const intoNeighbor = d
    const fromNeighbor = rotate(d, 2)
    if (isPortClosed(nb, fromNeighbor)) return false
    if (nb.type === 'heat_exchanger' && nb.isolated) return isHxFluidOpen(nb, fromNeighbor)
    if (nb.type === 'vent') return true
    if (nb.type === 'membrane')
      return (
        nb.dir === intoNeighbor ||
        rotate(nb.dir) === fromNeighbor ||
        (tier === 'low' && nb.dir === fromNeighbor)
      )
    if (nb.type === 'tank_ext') {
      const th = getTankHost(game, nx, ny)
      return !!(th && getPressureTier(th.b.type) === tier)
    }
    if (tier === 'low') {
      if (
        nb.type === 'pipe' ||
        nb.type === 'insulated_pipe' ||
        nb.type === 'tank' ||
        nb.type === 'gas_sep' ||
        nb.type === 'electrolyzer' ||
        nb.type === 'steam_trap'
      )
        return true
      if (nb.type === 'heat_exchanger') return isHxFluidOpen(nb, fromNeighbor)
      if (nb.type === 'caster') return fromNeighbor !== nb.dir
      if (nb.type === 'valve') return d === nb.dir || d === rotate(nb.dir, 2)
      if (nb.type === 'pump' || nb.type === 'intake') return nb.dir === fromNeighbor
      if (isChamber(nb) || nb.type === 'chamber_ext')
        return !isChamberDirSolidOut(nb, fromNeighbor) && !isChamberDirFuelIn(nb, fromNeighbor)
      if (nb.type === 'compressor') return nb.dir === intoNeighbor // back of compressor is low-P intake
      if (nb.type === 'regulator') return nb.dir === fromNeighbor // front of regulator is low-P outlet
      if (nb.type === 'cell') return !isPortClosed(nb, fromNeighbor)
      if (nb.type === 'turbine' || nb.type === 'hydro_turbine')
        return nb.dir === intoNeighbor || nb.dir === fromNeighbor
      return false
    } else {
      if (nb.type === 'hp_pipe' || nb.type === 'hp_tank') return true
      if (isChamber(nb) || nb.type === 'chamber_ext')
        return !isChamberDirSolidOut(nb, fromNeighbor) && !isChamberDirFuelIn(nb, fromNeighbor)
      if (nb.type === 'compressor') return nb.dir === fromNeighbor // front of compressor is high-P outlet
      if (nb.type === 'regulator' || nb.type === 'turbine' || nb.type === 'hydro_turbine')
        return nb.dir === intoNeighbor // back is high-P intake
      return false
    }
  }

  const lpPipes = []
  const insPipes = []
  const hpPipes = []
  for (let y = visY0; y <= visY1; y++) {
    for (let x = visX0; x <= visX1; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b || (b.type !== 'pipe' && b.type !== 'insulated_pipe' && b.type !== 'hp_pipe')) continue
      const tier = b.type === 'hp_pipe' ? 'high' : 'low'
      const dirs: Direction[] = []
      for (const d of DIRECTIONS) if (pipeConnected(x, y, tier, d)) dirs.push(d)
      if (b.type === 'hp_pipe') hpPipes.push({ x, y, b, dirs })
      else if (b.type === 'insulated_pipe') insPipes.push({ x, y, b, dirs })
      else lpPipes.push({ x, y, b, dirs })
    }
  }

  const renderPipeGroup = (cells: PipeCell[], outerColor: string, outerScale: number) => {
    if (cells.length === 0) return
    const half = ui.tileSize / 2
    const outerW = ui.tileSize * outerScale
    const innerW = ui.tileSize * 0.22

    const drawPipeLayer = (
      width: number | ((c: PipeCell) => number),
      colorFn: (c: PipeCell) => string | null,
      alphaFn?: (c: PipeCell) => number,
    ) => {
      ctx.save()
      ctx.lineCap = 'butt'
      ctx.lineJoin = 'round'
      for (const c of cells) {
        const col = colorFn(c)
        if (!col) continue
        const cx = c.x * ui.tileSize + half
        const cy = c.y * ui.tileSize + half
        const lw = typeof width === 'function' ? width(c) : width
        ctx.globalAlpha = alphaFn ? alphaFn(c) : 1
        ctx.fillStyle = col
        ctx.strokeStyle = col
        ctx.lineWidth = lw
        ctx.beginPath()
        ctx.arc(cx, cy, lw * 0.5, 0, Math.PI * 2)
        ctx.fill()
        for (const d of c.dirs) {
          ctx.beginPath()
          ctx.moveTo(cx, cy)
          ctx.lineTo(cx + DX[d] * (half + 0.6), cy + DY[d] * (half + 0.6))
          ctx.stroke()
        }
      }
      ctx.restore()
    }

    casing(ctx, cells, outerW, outerColor)
    drawPipeLayer(innerW, () => '#0f172a')
    drawPipeLayer(
      (c) => {
        const cap = getFluidMapKind(c.b.fluids) === 'gas' ? getGasCapSL(c.b.type) : PIPE_CAP_L
        const fill = Math.min(1, (c.b.volL || 0) / Math.max(1, cap))
        return Math.max(2.5, innerW * (0.48 + fill * 0.52))
      },
      (c) => (c.b.fluidType && c.b.volL > 0.05 ? (FLUIDS[c.b.fluidType] || FLUIDS.water).color : null),
      (c) => {
        const cap = getFluidMapKind(c.b.fluids) === 'gas' ? getGasCapSL(c.b.type) : PIPE_CAP_L
        return 0.45 + Math.min(1, (c.b.volL || 0) / Math.max(1, cap)) * 0.55
      },
    )
    // Metallic flange collars on pipe ends & junctions + subtle flow shimmer pulses
    ctx.save()
    for (const c of cells) {
      const cx = c.x * ui.tileSize + half
      const cy = c.y * ui.tileSize + half
      const isIns = c.b.type === 'insulated_pipe'
      const flangeCol = c.b.type === 'hp_pipe' ? '#fbbf24' : isIns ? '#fb923c' : '#94a3b8'
      // Flange ring on insulated/HP joints or terminal/corner junctions
      if (isIns || c.b.type === 'hp_pipe' || c.dirs.length !== 2) {
        ctx.strokeStyle = flangeCol
        ctx.globalAlpha = 0.55
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.arc(cx, cy, outerW * 0.48, 0, Math.PI * 2)
        ctx.stroke()
      }
      // Sealed cap indicator on explicitly closed pipe faces (parallel isolation)
      if (c.b.closedMask) {
        ctx.strokeStyle = '#f87171'
        ctx.globalAlpha = 0.85
        ctx.lineWidth = 2
        for (const d of DIRECTIONS) {
          if (!isPortClosed(c.b, d)) continue
          const ex = cx + DX[d] * (outerW * 0.52)
          const ey = cy + DY[d] * (outerW * 0.52)
          const px = -DY[d] * (outerW * 0.42)
          const py = DX[d] * (outerW * 0.42)
          ctx.beginPath()
          ctx.moveTo(ex - px, ey - py)
          ctx.lineTo(ex + px, ey + py)
          ctx.stroke()
        }
      }
      // Active flow highlight pulse inside moving pipes
      if (detail.level !== OVERVIEW && (c.b.lastFlowLS || 0) > 0.25 && c.b.fluidType) {
        const pulse = Math.sin(game.runtime.beltAnimTime * 7 + c.x * 0.9 + c.y * 0.7) * 0.5 + 0.5
        ctx.fillStyle = '#ffffff'
        ctx.globalAlpha = 0.14 + pulse * 0.24
        ctx.beginPath()
        ctx.arc(cx, cy, Math.max(1.6, innerW * 0.26), 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
  }

  renderPipeGroup(lpPipes, '#64748b', 0.38)
  renderPipeGroup(insPipes, '#ea580c', 0.46)
  renderPipeGroup(hpPipes, '#d97706', 0.44)

  // Dedicated Heat Pipe layer (copper sheath + temperature-reactive glowing core)
  const heatPipes: HeatCell[] = []
  for (let y = visY0; y <= visY1; y++) {
    for (let x = visX0; x <= visX1; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b || b.type !== 'heat_pipe') continue
      const dirs: Direction[] = []
      for (const d of DIRECTIONS) {
        if (isPortClosed(b, d)) continue
        const id = cellId(x, y, game.world.level),
          s = game.world.space
        if (joint(s, id, d) !== undefined) {
          dirs.push(d)
          continue
        }
        if (!planarPortFree(s, id, d)) continue
        const nx = x + DX[d],
          ny = y + DY[d]
        if (!inBounds(nx, ny)) continue
        const nb = getBuildingAt(game, nx, ny)
        if (!nb) continue
        const opp = rotate(d, 2)
        if (nb.type === 'heat_pipe') {
          if (!isPortClosed(nb, opp)) dirs.push(d)
        } else if (nb.type === 'bridge' || canHeatConductTarget(nb.type)) {
          dirs.push(d)
        }
      }
      heatPipes.push({ x, y, b, dirs })
    }
  }
  if (heatPipes.length > 0) {
    const half = ui.tileSize / 2
    const outerW = ui.tileSize * 0.4
    const coreW = ui.tileSize * 0.18
    const heatCoreColor = (tC: number) => {
      if (tC >= 700) return '#fde047'
      if (tC >= 400) return '#fb923c'
      if (tC >= 150) return '#f59e0b'
      if (tC >= 60) return '#ea580c'
      return '#94a3b8'
    }
    const drawHeatLayer = (width: number, colorFn: (cell: HeatCell) => string) => {
      ctx.save()
      ctx.lineCap = 'butt'
      ctx.lineJoin = 'round'
      for (const c of heatPipes) {
        const col = colorFn(c)
        const cx = c.x * ui.tileSize + half
        const cy = c.y * ui.tileSize + half
        ctx.fillStyle = col
        ctx.strokeStyle = col
        ctx.lineWidth = width
        ctx.beginPath()
        ctx.arc(cx, cy, width * 0.5, 0, Math.PI * 2)
        ctx.fill()
        for (const d of c.dirs) {
          ctx.beginPath()
          ctx.moveTo(cx, cy)
          ctx.lineTo(cx + DX[d] * (half + 0.6), cy + DY[d] * (half + 0.6))
          ctx.stroke()
        }
      }
      ctx.restore()
    }
    casing(ctx, heatPipes, outerW, '#7c2d12')
    drawHeatLayer(outerW * 0.72, () => '#c2410c')
    drawHeatLayer(coreW, (c) => heatCoreColor(typeof c.b.temp === 'number' ? c.b.temp : AMBIENT_TEMP))
    ctx.save()
    for (const c of heatPipes) {
      const cx = c.x * ui.tileSize + half
      const cy = c.y * ui.tileSize + half
      // Copper coupling ring
      ctx.strokeStyle = '#fdba74'
      ctx.globalAlpha = 0.65
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.arc(cx, cy, outerW * 0.44, 0, Math.PI * 2)
      ctx.stroke()
      // Sealed face indicators
      if (c.b.closedMask) {
        ctx.strokeStyle = '#f87171'
        ctx.globalAlpha = 0.85
        ctx.lineWidth = 2
        for (const d of DIRECTIONS) {
          if (!isPortClosed(c.b, d)) continue
          const ex = cx + DX[d] * (outerW * 0.52)
          const ey = cy + DY[d] * (outerW * 0.52)
          const px2 = -DY[d] * (outerW * 0.42)
          const py2 = DX[d] * (outerW * 0.42)
          ctx.beginPath()
          ctx.moveTo(ex - px2, ey - py2)
          ctx.lineTo(ex + px2, ey + py2)
          ctx.stroke()
        }
      }
      // Active thermal conduction pulse
      if ((c.b.lastTransferKW || 0) > 0) {
        const pulse = Math.sin(game.runtime.beltAnimTime * 6 + c.x * 0.8 + c.y * 0.8) * 0.5 + 0.5
        ctx.fillStyle = '#fef08a'
        ctx.globalAlpha = 0.22 + pulse * 0.35
        ctx.beginPath()
        ctx.arc(cx, cy, Math.max(2, coreW * 0.42), 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
  }
}
