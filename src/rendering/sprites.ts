import type { BuildingId } from '@/data/buildings'
import { detail, detailFor, FINE, OVERVIEW, iconDetail } from './detail'
import { sprites } from './textures'

// Chassis artwork uses 128 logical units at every output resolution.
const S = 128

function bakeChassisBase(
  c: CanvasRenderingContext2D,
  level: number,
  borderCol: string,
  topBg: string,
  botBg: string,
  radius = 18,
) {
  const p = 7,
    w = S - p * 2,
    h = S - p * 2
  // North-west key light and a short contact shadow.
  c.save()
  c.fillStyle = 'rgba(0, 0, 0, 0.36)'
  c.beginPath()
  if (c.roundRect) c.roundRect(p + 2, p + 5, w, h, radius)
  else c.rect(p + 2, p + 5, w, h)
  c.fill()
  // Main metallic gradient chassis
  const g = c.createLinearGradient(p, p, w * 0.64, p + h)
  g.addColorStop(0, topBg)
  g.addColorStop(1, botBg)
  c.fillStyle = g
  c.beginPath()
  if (c.roundRect) c.roundRect(p, p, w, h, radius)
  else c.rect(p, p, w, h)
  c.fill()
  // Top metallic bevel specular highlight
  c.strokeStyle = 'rgba(255, 255, 255, 0.14)'
  c.lineWidth = 3
  c.beginPath()
  c.moveTo(p + radius, p + 3)
  c.lineTo(p + w - radius, p + 3)
  c.stroke()
  // Outer industrial rim
  c.strokeStyle = borderCol
  c.lineWidth = 4.5
  c.beginPath()
  if (c.roundRect) c.roundRect(p, p, w, h, radius)
  else c.rect(p, p, w, h)
  c.stroke()
  if (level === OVERVIEW) {
    c.restore()
    return
  }
  if (level >= FINE) {
    const gleam = c.createLinearGradient(p, p, p + w, p + h)
    gleam.addColorStop(0, '#f6faff79')
    gleam.addColorStop(0.27, '#e0f6ff0a')
    gleam.addColorStop(0.48, '#eff8ff35')
    gleam.addColorStop(0.55, '#dff6ff04')
    gleam.addColorStop(1, '#02091985')
    c.lineWidth = 4
    c.strokeStyle = gleam
    c.stroke()
  }
  // Metal lip and inset cooling slots, baked at sprite resolution.
  c.fillStyle = '#00000059'
  c.fillRect(29, S - 17, S - 58, 8)
  c.fillStyle = borderCol
  for (const x of [35, 48, 61, 74, 87]) c.fillRect(x, S - 16, 7, 3)
  c.fillStyle = '#ffffff44'
  c.fillRect(33, 12, S - 66, 3)
  // 4 recessed corner rivets
  c.fillStyle = 'rgba(148, 163, 184, 0.55)'
  for (const [rx, ry] of [
    [p + 13, p + 13],
    [p + w - 13, p + 13],
    [p + 13, p + h - 13],
    [p + w - 13, p + h - 13],
  ] as const) {
    c.beginPath()
    c.arc(rx, ry, 4.2, 0, Math.PI * 2)
    c.fill()
    if (level >= FINE) {
      c.beginPath()
      c.arc(rx, ry, 3, Math.PI, Math.PI * 1.6)
      c.lineWidth = 1.8
      c.strokeStyle = '#fbf7da99'
      c.stroke()
    }
  }
  c.restore()
}

export function getBuildingSprite(type: BuildingId, variant = '', quality = detail) {
  return sprites.get('machine/' + type + '/' + variant, quality, S, (c, level) =>
    paintMachine(c, type, variant, level),
  )
}

const largeThumbnail = detailFor(1.6, 3)
export function buildingThumbnail(type: BuildingId, pixels = iconDetail.pixels) {
  return getBuildingSprite(type, '', pixels > iconDetail.pixels ? largeThumbnail : iconDetail)
}

function paintMachine(c: CanvasRenderingContext2D, type: BuildingId, variant: string, level: number) {
  const cx = S / 2,
    cy = S / 2

  if (type === 'furnace') {
    bakeChassisBase(c, level, '#f97316', '#5c1d0b', '#2b0d06', 18)
    // Refractory brick inner ring
    c.fillStyle = '#1c0a04'
    c.beginPath()
    c.arc(cx, cy, 34, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = '#c2410c'
    c.lineWidth = 4
    c.stroke()
    // Glowing hearth core
    const hg = c.createRadialGradient(cx, cy, 4, cx, cy, 26)
    hg.addColorStop(0, '#fef08a')
    hg.addColorStop(0.45, '#f97316')
    hg.addColorStop(1, '#7c2d12')
    c.fillStyle = hg
    c.beginPath()
    c.arc(cx, cy, 25, 0, Math.PI * 2)
    c.fill()
    // Vent louver ticks around hearth
    c.strokeStyle = 'rgba(255, 237, 213, 0.35)'
    c.lineWidth = 2.5
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      c.beginPath()
      c.moveTo(cx + Math.cos(a) * 28, cy + Math.sin(a) * 28)
      c.lineTo(cx + Math.cos(a) * 35, cy + Math.sin(a) * 35)
      c.stroke()
    }
  } else if (type === 'smelter') {
    bakeChassisBase(c, level, '#fb923c', '#3b1d14', '#180d0b', 18)
    // 4 copper arc-furnace busbars
    c.fillStyle = '#d97706'
    for (const [bx, by] of [
      [24, 24],
      [S - 36, 24],
      [24, S - 36],
      [S - 36, S - 36],
    ] as const) {
      c.fillRect(bx, by, 12, 12)
    }
    // Ceramic crucible ring
    c.fillStyle = '#0f172a'
    c.beginPath()
    c.arc(cx, cy, 32, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = '#fb923c'
    c.lineWidth = 4
    c.stroke()
    const eg = c.createRadialGradient(cx, cy, 3, cx, cy, 24)
    eg.addColorStop(0, '#fff7ed')
    eg.addColorStop(0.4, '#fb923c')
    eg.addColorStop(1, '#9a3412')
    c.fillStyle = eg
    c.beginPath()
    c.arc(cx, cy, 23, 0, Math.PI * 2)
    c.fill()
  } else if (type === 'chamber_ext' || type === 'tank_ext') {
    const roleCol =
      variant === 'insulate'
        ? '#fbbf24'
        : variant === 'catalyst' || variant === 'stir'
          ? '#c084fc'
          : '#38bdf8'
    const isHP = variant.includes('hp')
    bakeChassisBase(c, level, roleCol, isHP ? '#332615' : '#212e45', isHP ? '#1c150c' : '#111928', 16)
    // Inner industrial ribs
    c.strokeStyle = roleCol + '55'
    c.lineWidth = 3
    c.strokeRect(24, 24, S - 48, S - 48)
    c.strokeStyle = 'rgba(148,163,184,0.22)'
    c.lineWidth = 2
    for (let ry = 36; ry <= S - 36; ry += 18) {
      c.beginPath()
      c.moveTo(28, ry)
      c.lineTo(S - 28, ry)
      c.stroke()
    }
  } else if (type === 'tank' || type === 'hp_tank') {
    const isHP = type === 'hp_tank'
    bakeChassisBase(
      c,
      level,
      isHP ? '#f59e0b' : '#38bdf8',
      isHP ? '#3b2c15' : '#24344d',
      isHP ? '#1b140a' : '#111a2b',
      20,
    )
    // Heavy reinforcement hoops for HP tank
    if (isHP) {
      c.strokeStyle = 'rgba(251, 191, 36, 0.45)'
      c.lineWidth = 5
      c.beginPath()
      c.moveTo(14, 34)
      c.lineTo(S - 14, 34)
      c.moveTo(14, S - 34)
      c.lineTo(S - 14, S - 34)
      c.stroke()
    }
    // Recessed sight glass window frame
    c.fillStyle = '#070d19'
    c.beginPath()
    if (c.roundRect) c.roundRect(22, 18, S - 44, S - 36, 10)
    else c.rect(22, 18, S - 44, S - 36)
    c.fill()
    c.strokeStyle = 'rgba(148, 163, 184, 0.42)'
    c.lineWidth = 2.5
    c.stroke()
    // Graduated tick marks on sight glass
    c.strokeStyle = 'rgba(148, 163, 184, 0.35)'
    c.lineWidth = 2
    for (let gy = 34; gy <= S - 34; gy += 16) {
      c.beginPath()
      c.moveTo(25, gy)
      c.lineTo(35, gy)
      c.stroke()
    }
  } else if (type === 'cell') {
    bakeChassisBase(c, level, '#a3e635', '#172a1c', '#0b1410', 18)
    c.fillStyle = '#07110d'
    c.fillRect(22, 24, S - 44, S - 48)
    c.strokeStyle = 'rgba(163, 230, 53, 0.55)'
    c.lineWidth = 2.5
    c.strokeRect(22, 24, S - 44, S - 48)
    c.fillStyle = '#38bdf8'
    c.fillRect(28, 16, 12, 10)
    c.fillStyle = '#fbbf24'
    c.fillRect(S - 40, 16, 12, 10)
  } else if (type === 'turbine' || type === 'hydro_turbine') {
    const isH = type === 'hydro_turbine'
    bakeChassisBase(c, level, isH ? '#38bdf8' : '#34d399', isH ? '#122c3f' : '#103028', '#09151a', 18)
    // Copper stator coil ring
    c.fillStyle = '#070f18'
    c.beginPath()
    c.arc(cx, cy, 38, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = isH ? '#0284c7' : '#059669'
    c.lineWidth = 6
    c.stroke()
    c.strokeStyle = 'rgba(251, 191, 36, 0.5)'
    c.lineWidth = 2.5
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      c.beginPath()
      c.moveTo(cx + Math.cos(a) * 32, cy + Math.sin(a) * 32)
      c.lineTo(cx + Math.cos(a) * 40, cy + Math.sin(a) * 40)
      c.stroke()
    }
  } else if (type === 'miner') {
    bakeChassisBase(c, level, '#38bdf8', '#25354e', '#111a29', 16)
    // Hazard stripes at bottom edge
    c.fillStyle = 'rgba(250, 204, 21, 0.25)'
    c.fillRect(22, S - 24, S - 44, 8)
    // Heavy drill bore collar
    c.fillStyle = '#09111e'
    c.beginPath()
    c.arc(cx, cy, 31, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = '#64748b'
    c.lineWidth = 5
    c.stroke()
    c.strokeStyle = '#38bdf8'
    c.lineWidth = 2.5
    c.beginPath()
    c.arc(cx, cy, 18, 0, Math.PI * 2)
    c.stroke()
    c.fillStyle = '#94a3b8'
    c.beginPath()
    c.arc(cx, cy, 8, 0, Math.PI * 2)
    c.fill()
  } else if (type === 'pump') {
    bakeChassisBase(c, level, '#38bdf8', '#0c3554', '#081b2e', 22)
    c.fillStyle = '#0284c7'
    c.beginPath()
    c.arc(cx, cy, 32, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = '#bae6fd'
    c.lineWidth = 4.5
    c.stroke()
    c.fillStyle = '#e0f2fe'
    c.beginPath()
    c.arc(cx, cy, 9, 0, Math.PI * 2)
    c.fill()
  } else if (type === 'intake') {
    bakeChassisBase(c, level, '#22d3ee', '#113442', '#0a1b24', 18)
    c.fillStyle = '#07131a'
    c.beginPath()
    c.arc(cx, cy, 36, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = 'rgba(34, 211, 238, 0.22)'
    c.lineWidth = 2
    c.beginPath()
    c.arc(cx, cy, 22, 0, Math.PI * 2)
    c.stroke()
    c.strokeStyle = '#22d3ee'
    c.lineWidth = 3.5
    c.beginPath()
    c.arc(cx, cy, 36, 0, Math.PI * 2)
    c.stroke()
  } else if (type === 'caster') {
    bakeChassisBase(c, level, '#f97316', '#3a2218', '#181114', 16)
    // Molten crucible pouring channel & mold rails
    c.fillStyle = '#0f172a'
    c.fillRect(24, 24, S - 48, S - 48)
    c.strokeStyle = '#ea580c'
    c.lineWidth = 3
    c.strokeRect(24, 24, S - 48, S - 48)
    c.fillStyle = 'rgba(251, 146, 60, 0.22)'
    c.fillRect(28, 28, S - 56, S - 56)
  } else if (type === 'assembler') {
    bakeChassisBase(c, level, '#0ea5e9', '#1e3545', '#0e1b26', 16)
    c.fillStyle = '#09131d'
    c.fillRect(24, 24, S - 48, S - 48)
    c.strokeStyle = 'rgba(56, 189, 248, 0.45)'
    c.lineWidth = 2.5
    c.strokeRect(24, 24, S - 48, S - 48)
    // Dual CNC rail guides
    c.strokeStyle = '#64748b'
    c.lineWidth = 3
    c.beginPath()
    c.moveTo(24, 42)
    c.lineTo(S - 24, 42)
    c.moveTo(24, S - 42)
    c.lineTo(S - 24, S - 42)
    c.stroke()
  } else if (type === 'solar') {
    bakeChassisBase(c, level, '#60a5fa', '#1e3a8a', '#172554', 12)
    // 4x4 photovoltaic cell grid
    c.fillStyle = '#1d4ed8'
    c.fillRect(16, 16, S - 32, S - 32)
    c.strokeStyle = 'rgba(147, 197, 253, 0.55)'
    c.lineWidth = 2
    for (let i = 1; i < 4; i++) {
      const p = 16 + ((S - 32) * i) / 4
      c.beginPath()
      c.moveTo(p, 16)
      c.lineTo(p, S - 16)
      c.moveTo(16, p)
      c.lineTo(S - 16, p)
      c.stroke()
    }
    // Diagonal glass sheen
    c.fillStyle = 'rgba(255, 255, 255, 0.10)'
    c.beginPath()
    c.moveTo(16, 16)
    c.lineTo(S * 0.62, 16)
    c.lineTo(16, S * 0.62)
    c.closePath()
    c.fill()
  } else if (type === 'heat_exchanger') {
    bakeChassisBase(c, level, '#fb923c', '#33221a', '#151c2b', 16)
    // Alternating copper & cyan radiator fins
    for (let i = 0; i < 5; i++) {
      const fx = 24 + i * 18
      c.fillStyle = i % 2 === 0 ? '#f97316' : '#38bdf8'
      c.fillRect(fx, 24, 9, S - 48)
    }
  } else if (type === 'compressor' || type === 'regulator') {
    const isComp = type === 'compressor'
    bakeChassisBase(c, level, isComp ? '#f59e0b' : '#34d399', isComp ? '#362612' : '#103024', '#0f172a', 16)
    // Cooling cylinder fins
    c.strokeStyle = isComp ? 'rgba(251,191,36,0.45)' : 'rgba(52,211,153,0.45)'
    c.lineWidth = 4
    for (let fy = 32; fy <= S - 32; fy += 16) {
      c.beginPath()
      c.moveTo(24, fy)
      c.lineTo(S - 24, fy)
      c.stroke()
    }
    c.fillStyle = '#0f172a'
    c.beginPath()
    c.arc(cx, cy, 24, 0, Math.PI * 2)
    c.fill()
    c.strokeStyle = isComp ? '#fbbf24' : '#34d399'
    c.lineWidth = 3.5
    c.stroke()
  } else if (type === 'membrane') {
    bakeChassisBase(c, level, '#76ded6', '#173b46', '#101f2e', 16)
    // Only the membrane turns. Chassis lighting stays fixed in world space.
    c.save()
    if (variant === 'vertical') {
      c.translate(0, S)
      c.rotate(-Math.PI / 2)
    }
    c.fillStyle = '#0a1928'
    c.fillRect(24, 30, 80, 68)
    for (let row = 0; row < 3; row++) {
      const y = 37 + row * 21
      const gradient = c.createLinearGradient(0, y, 0, y + 13)
      gradient.addColorStop(0, '#dcfffa')
      gradient.addColorStop(0.4, '#67d2d8')
      gradient.addColorStop(1, '#246672')
      c.fillStyle = gradient
      c.fillRect(30, y, 68, 13)
      c.fillStyle = '#d0924d'
      for (const x of [31, 91]) c.fillRect(x, y - 2, 6, 17)
      c.fillStyle = '#173949'
      for (let i = 0; i < 6; i++) c.fillRect(43 + i * 8, y + 5, 3, 4)
    }
    c.restore()
  } else if (type === 'gas_sep' || type === 'electrolyzer') {
    const isEl = type === 'electrolyzer'
    bakeChassisBase(c, level, isEl ? '#c084fc' : '#a78bfa', '#241a3d', '#110f24', 16)
    c.fillStyle = '#0b1021'
    c.fillRect(24, 24, S - 48, S - 48)
    if (isEl) {
      c.fillStyle = 'rgba(56,189,248,0.35)'
      c.fillRect(26, 46, S - 52, S - 72)
      c.fillStyle = '#94a3b8'
      c.fillRect(38, 30, 12, S - 60)
      c.fillRect(S - 50, 30, 12, S - 60)
    } else {
      // Membrane diagonal sieve
      c.strokeStyle = '#c084fc'
      c.lineWidth = 4
      c.setLineDash([7, 5])
      c.beginPath()
      c.moveTo(28, S - 28)
      c.lineTo(S - 28, 28)
      c.stroke()
      c.setLineDash([])
    }
  } else if (type === 'storage') {
    bakeChassisBase(c, level, '#94a3b8', '#2a364a', '#161e2e', 14)
    c.strokeStyle = 'rgba(148,163,184,0.35)'
    c.lineWidth = 3
    c.strokeRect(24, 24, S - 48, S - 48)
    c.beginPath()
    c.moveTo(24, 24)
    c.lineTo(S - 24, S - 24)
    c.moveTo(S - 24, 24)
    c.lineTo(24, S - 24)
    c.stroke()
  } else if (type === 'splitter' || type === 'merger') {
    bakeChassisBase(c, level, '#818cf8', '#312e81', '#1e1b4b', 14)
    c.strokeStyle = 'rgba(199,210,254,0.35)'
    c.lineWidth = 3
    c.strokeRect(26, 26, S - 52, S - 52)
  } else if (type === 'steam_trap' || type === 'vent') {
    bakeChassisBase(c, level, type === 'steam_trap' ? '#38bdf8' : '#94a3b8', '#233146', '#101826', 16)
    c.strokeStyle = type === 'steam_trap' ? '#7dd3fc' : '#94a3b8'
    c.lineWidth = 5
    c.lineCap = 'round'
    for (let ly = 38; ly <= S - 38; ly += 18) {
      c.beginPath()
      c.moveTo(30, ly)
      c.lineTo(S - 30, ly)
      c.stroke()
    }
  } else if (type === 'terminal' || type === 'relay') {
    bakeChassisBase(c, level, type === 'terminal' ? '#facc15' : '#38bdf8', '#1e2f4d', '#0d1729', 22)
    c.strokeStyle = type === 'terminal' ? 'rgba(250,204,21,0.55)' : 'rgba(56,189,248,0.55)'
    c.lineWidth = 4
    c.beginPath()
    c.arc(cx, cy, 34, 0, Math.PI * 2)
    c.stroke()
    c.beginPath()
    c.arc(cx, cy, 20, 0, Math.PI * 2)
    c.stroke()
  } else {
    bakeChassisBase(c, level, '#64748b', '#1e293b', '#0f172a', 14)
  }
}
