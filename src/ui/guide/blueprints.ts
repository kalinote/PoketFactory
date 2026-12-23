import { sfxRotate } from '@/audio/effects'
import { requiredAt } from '@/core/collections'
import { DIRECTIONS } from '@/core/directions'
import { DX, DY } from '@/data/balance'
import type { Blueprint, BlueprintTile } from '@/data/guide/blueprints'
import { getBuildingSprite } from '@/rendering/sprites'
import { canvasContext } from '@/ui/dom'
import { buildingSymbols } from '@/ui/icons'

export function renderBlueprintContainer(bp: Blueprint) {
  if (!bp || !bp.tiles) return ''
  return `
          <div class="bp-box" id="guideBpBox">
            <div class="bp-head">
              <span>推荐结构 · ${bp.title}</span>
              <span style="color:#64748b;font-weight:600;font-size:10px;">点击建筑查看名称与状态</span>
            </div>
            <canvas class="bp-canvas" id="guideBpCanvas"></canvas>
            <div class="bp-inspect" id="guideBpInspect">
              <span style="color:#93a4c3;">点击上方地图示例中的任意建筑，查看建筑名称与推荐配置状态</span>
            </div>
            <div class="bp-cap">${bp.caption}</div>
          </div>
        `
}

function drawMiniMapBlueprint(canvas: HTMLCanvasElement, bp: Blueprint, selIdx = -1) {
  const cols = bp.cols || 5
  const rows = bp.rows || 2
  const rect = canvas.getBoundingClientRect()
  const cssW = Math.round(rect.width || 340)
  const pad = 12
  const ts = Math.max(24, Math.min(52, Math.floor((cssW - pad * 2) / cols)))
  const cssH = rows * ts + pad * 2
  const offX = Math.floor((cssW - cols * ts) / 2)
  const offY = pad
  canvas.style.height = cssH + 'px'
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr)
    canvas.height = Math.round(cssH * dpr)
  }

  const c = canvasContext(canvas)
  c.save()
  c.scale(dpr, dpr)
  c.clearRect(0, 0, cssW, cssH)

  const rRect = (x: number, y: number, w: number, h: number, r: number) => {
    c.beginPath()
    if (c.roundRect) c.roundRect(x, y, w, h, r)
    else c.rect(x, y, w, h)
  }
  const miniArrow = (ax: number, ay: number, dir: number, sz: number, col: string) => {
    const ang = ((dir - 1) * Math.PI) / 2
    c.save()
    c.translate(ax, ay)
    c.rotate(ang)
    c.fillStyle = col
    c.beginPath()
    c.moveTo(sz, 0)
    c.lineTo(-sz * 0.7, -sz * 0.7)
    c.lineTo(-sz * 0.7, sz * 0.7)
    c.closePath()
    c.fill()
    c.restore()
  }

  // 1. Real map grid tiles
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const px = offX + col * ts,
        py = offY + r * ts
      c.fillStyle = (r + col) % 2 === 0 ? '#111927' : '#141d2e'
      c.fillRect(px, py, ts, ts)
      c.strokeStyle = 'rgba(51, 65, 85, 0.35)'
      c.lineWidth = 1
      c.strokeRect(px + 0.5, py + 0.5, ts - 1, ts - 1)
    }
  }

  // 2. Real terrain tiles (water, iron_ore, copper_ore, coal)
  for (const tr of bp.terrains || []) {
    const px = offX + tr.c * ts,
      py = offY + tr.r * ts
    if (tr.kind === 'water') {
      c.fillStyle = '#0c4a6e'
      c.fillRect(px, py, ts, ts)
      c.strokeStyle = 'rgba(56,189,248,0.45)'
      c.lineWidth = 1.2
      c.beginPath()
      c.arc(px + ts * 0.5, py + ts * 0.55, ts * 0.22, Math.PI * 0.15, Math.PI * 0.85)
      c.stroke()
    } else {
      const colMap = { iron_ore: '#60a5fa', copper_ore: '#f97316', coal: '#64748b', galena_ore: '#a78bfa' }
      c.fillStyle =
        tr.kind === 'copper_ore'
          ? 'rgba(124,45,18,0.42)'
          : tr.kind === 'iron_ore'
            ? 'rgba(30,58,138,0.35)'
            : 'rgba(30,41,59,0.55)'
      c.fillRect(px, py, ts, ts)
      c.fillStyle = colMap[tr.kind] || '#94a3b8'
      for (const [ox, oy] of [
        [0.32, 0.34],
        [0.66, 0.36],
        [0.49, 0.66],
      ] as const) {
        c.beginPath()
        c.moveTo(px + ts * ox, py + ts * (oy - 0.11))
        c.lineTo(px + ts * (ox + 0.11), py + ts * oy)
        c.lineTo(px + ts * ox, py + ts * (oy + 0.11))
        c.lineTo(px + ts * (ox - 0.11), py + ts * oy)
        c.closePath()
        c.fill()
      }
    }
  }

  // Lookup grid for auto-connecting pipes & seamless extensions
  const tileAt = (cc: number, rr: number) => (bp.tiles || []).find((t) => t.c === cc && t.r === rr)
  const isFluidLike = (t: BlueprintTile | undefined, tier: string) => {
    if (!t) return false
    if (t.type === 'bridge') return true
    if (tier === 'high')
      return [
        'hp_pipe',
        'membrane',
        'hp_tank',
        'tank_ext',
        'compressor',
        'regulator',
        'turbine',
        'hydro_turbine',
        'furnace',
        'smelter',
        'chamber_ext',
      ].includes(t.type)
    return [
      'pipe',
      'valve',
      'tank',
      'tank_ext',
      'pump',
      'intake',
      'furnace',
      'smelter',
      'chamber_ext',
      'cell',
      'membrane',
      'insulated_pipe',
      'steam_trap',
      'vent',
      'turbine',
      'hydro_turbine',
      'compressor',
      'regulator',
    ].includes(t.type)
  }

  // 3. Draw wireless power wires (if any)
  for (const w of bp.wires || []) {
    c.save()
    c.setLineDash([4, 3])
    c.strokeStyle = 'rgba(250, 204, 21, 0.72)'
    c.lineWidth = 1.6
    c.beginPath()
    c.moveTo(offX + (w.x1 + 0.5) * ts, offY + (w.y1 + 0.5) * ts)
    c.lineTo(offX + (w.x2 + 0.5) * ts, offY + (w.y2 + 0.5) * ts)
    c.stroke()
    c.restore()
  }

  // 4. Draw each building in authentic in-game map style
  ;(bp.tiles || []).forEach((t, idx) => {
    const px = offX + t.c * ts,
      py = offY + t.r * ts
    const cx = px + ts / 2,
      cy = py + ts / 2
    const d = t.dir ?? 1

    if (t.type === 'belt') {
      const bw = ts * 0.56
      c.fillStyle = '#1e293b'
      c.strokeStyle = '#64748b'
      c.lineWidth = 1.6
      if (d === 1 || d === 3) {
        c.fillRect(px, cy - bw / 2, ts, bw)
        c.beginPath()
        c.moveTo(px, cy - bw / 2)
        c.lineTo(px + ts, cy - bw / 2)
        c.moveTo(px, cy + bw / 2)
        c.lineTo(px + ts, cy + bw / 2)
        c.stroke()
      } else {
        c.fillRect(cx - bw / 2, py, bw, ts)
        c.beginPath()
        c.moveTo(cx - bw / 2, py)
        c.lineTo(cx - bw / 2, py + ts)
        c.moveTo(cx + bw / 2, py)
        c.lineTo(cx + bw / 2, py + ts)
        c.stroke()
      }
      // Cyan directional chevrons
      const ang = ((d - 1) * Math.PI) / 2
      c.save()
      c.translate(cx, cy)
      c.rotate(ang)
      c.strokeStyle = '#38bdf8'
      c.lineWidth = 1.8
      c.lineCap = 'round'
      for (const ox of [-ts * 0.16, ts * 0.16]) {
        c.beginPath()
        c.moveTo(ox - 4, -5)
        c.lineTo(ox + 2, 0)
        c.lineTo(ox - 4, 5)
        c.stroke()
      }
      c.restore()
      if (t.itemColor) {
        c.fillStyle = t.itemColor
        c.beginPath()
        c.arc(cx, cy, ts * 0.14, 0, Math.PI * 2)
        c.fill()
        c.strokeStyle = '#e2e8f0'
        c.lineWidth = 1
        c.stroke()
      }
    } else if (
      t.type === 'pipe' ||
      t.type === 'insulated_pipe' ||
      t.type === 'hp_pipe' ||
      t.type === 'valve'
    ) {
      const isHP = t.type === 'hp_pipe'
      const tier = isHP ? 'high' : 'low'
      const pw = ts * 0.34
      const rimCol = isHP ? '#f59e0b' : '#38bdf8'
      const fillCol = t.fluidColor || (isHP ? '#fbbf24' : '#38bdf8')
      c.lineCap = 'round'
      let anyConn = false
      for (const dd of DIRECTIONS) {
        const nb = tileAt(t.c + DX[dd], t.r + DY[dd])
        if (isFluidLike(nb, tier)) {
          anyConn = true
          c.strokeStyle = rimCol
          c.lineWidth = pw
          c.beginPath()
          c.moveTo(cx, cy)
          c.lineTo(cx + DX[dd] * ts * 0.5, cy + DY[dd] * ts * 0.5)
          c.stroke()
          c.strokeStyle = fillCol
          c.lineWidth = pw * 0.58
          c.beginPath()
          c.moveTo(cx, cy)
          c.lineTo(cx + DX[dd] * ts * 0.5, cy + DY[dd] * ts * 0.5)
          c.stroke()
        }
      }
      if (!anyConn) {
        c.fillStyle = rimCol
        c.beginPath()
        c.arc(cx, cy, pw * 0.5, 0, Math.PI * 2)
        c.fill()
      }
      if (t.type === 'valve') {
        c.fillStyle = '#0f172a'
        c.beginPath()
        c.arc(cx, cy, ts * 0.24, 0, Math.PI * 2)
        c.fill()
        c.strokeStyle = '#34d399'
        c.lineWidth = 2
        c.stroke()
        miniArrow(cx + DX[d] * ts * 0.14, cy + DY[d] * ts * 0.14, d, 4.5, '#34d399')
      }
    } else if (t.type === 'hub') {
      rRect(px + 2, py + 2, ts - 4, ts - 4, 7)
      c.fillStyle = '#1e293b'
      c.fill()
      c.strokeStyle = '#38bdf8'
      c.lineWidth = 2
      c.stroke()
      c.fillStyle = '#f8fafc'
      c.font = '700 9px sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText('交易', cx, cy - 5)
      c.fillStyle = '#fbbf24'
      c.font = '800 8px sans-serif'
      c.fillText('HUB', cx, cy + 7)
    } else if (t.type === 'miner' || t.type === 'pump' || t.type === 'intake') {
      c.drawImage(getBuildingSprite(t.type), px, py, ts, ts)
      if (t.type === 'intake') {
        c.save()
        c.translate(cx, cy)
        c.fillStyle = '#67e8f9'
        for (let k = 0; k < 3; k++) {
          c.save()
          c.rotate((k * Math.PI * 2) / 3)
          c.beginPath()
          c.ellipse(0, -ts * 0.135, ts * 0.055, ts * 0.125, 0.25, 0, Math.PI * 2)
          c.fill()
          c.restore()
        }
        c.fillStyle = '#cffafe'
        c.beginPath()
        c.arc(0, 0, ts * 0.075, 0, Math.PI * 2)
        c.fill()
        c.restore()
      }
      miniArrow(cx + DX[d] * ts * 0.34, cy + DY[d] * ts * 0.34, d, 5, '#fbbf24')
    } else if (t.type === 'furnace' || t.type === 'smelter') {
      c.drawImage(getBuildingSprite(t.type), px, py, ts, ts)
      if (t.type === 'furnace') {
        c.fillStyle = '#fff7ed'
        c.font = '800 10px sans-serif'
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.fillText('火', cx, cy + 0.5)
      }
      if (typeof t.sOut === 'number')
        miniArrow(cx + DX[t.sOut] * ts * 0.34, cy + DY[t.sOut] * ts * 0.34, t.sOut, 4.5, '#fbbf24')
      if (typeof t.gOut === 'number')
        miniArrow(cx + DX[t.gOut] * ts * 0.34, cy + DY[t.gOut] * ts * 0.34, t.gOut, 4.5, '#a78bfa')
    } else if (t.type === 'chamber_ext' || t.type === 'tank_ext') {
      const isT = t.type === 'tank_ext'
      const roleCol =
        t.modRole === 'insulate'
          ? '#fbbf24'
          : t.modRole === 'catalyst' || t.modRole === 'stir'
            ? '#c084fc'
            : '#38bdf8'
      rRect(px + 2, py + 2, ts - 4, ts - 4, 7)
      c.fillStyle = isT ? '#182438' : '#1e1b2e'
      c.fill()
      c.strokeStyle = roleCol
      c.lineWidth = 1.8
      c.stroke()
      const txt = isT
        ? t.modRole === 'insulate'
          ? '承压'
          : t.modRole === 'stir'
            ? '搅拌'
            : '扩罐'
        : t.modRole === 'insulate'
          ? '保温'
          : t.modRole === 'catalyst'
            ? '催化'
            : '扩腔'
      c.fillStyle = roleCol
      c.font = '800 9.5px sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(txt, cx, cy)
      if (typeof t.sOut === 'number')
        miniArrow(cx + DX[t.sOut] * ts * 0.36, cy + DY[t.sOut] * ts * 0.36, t.sOut, 4.2, '#fbbf24')
      if (typeof t.gOut === 'number')
        miniArrow(cx + DX[t.gOut] * ts * 0.36, cy + DY[t.gOut] * ts * 0.36, t.gOut, 4.2, '#a78bfa')
    } else if (t.type === 'tank' || t.type === 'hp_tank') {
      const isHP = t.type === 'hp_tank'
      rRect(px + 2, py + 2, ts - 4, ts - 4, 7)
      c.fillStyle = isHP ? '#292012' : '#1e293b'
      c.fill()
      c.strokeStyle = isHP ? '#f59e0b' : '#38bdf8'
      c.lineWidth = 2
      c.stroke()
      rRect(px + 6, py + 6, ts - 12, ts - 12, 4)
      c.fillStyle = '#0b1220'
      c.fill()
      c.fillStyle = t.fluidColor || (isHP ? 'rgba(245,158,11,0.55)' : 'rgba(56,189,248,0.65)')
      c.fillRect(px + 6, py + ts * 0.5, ts - 12, ts * 0.5 - 6)
      if (isHP) {
        c.fillStyle = '#fbbf24'
        c.font = '800 9px sans-serif'
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.fillText('HP', cx, cy)
      }
      if (t.topPortMask) {
        for (const dd of DIRECTIONS) {
          if (t.topPortMask & (1 << dd)) {
            c.fillStyle = '#70deff'
            c.strokeStyle = '#05283a'
            c.lineWidth = 1.5
            c.beginPath()
            c.arc(cx + DX[dd] * ts * 0.36, cy + DY[dd] * ts * 0.36, 3.5, 0, Math.PI * 2)
            c.fill()
            c.stroke()
          }
        }
      }
    } else if (t.type === 'turbine' || t.type === 'hydro_turbine') {
      const isH = t.type === 'hydro_turbine'
      c.drawImage(getBuildingSprite(t.type), px, py, ts, ts)
      c.strokeStyle = isH ? '#7dd3fc' : '#6ee7b7'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(cx - 8, cy)
      c.lineTo(cx + 8, cy)
      c.moveTo(cx, cy - 8)
      c.lineTo(cx, cy + 8)
      c.stroke()
      miniArrow(cx + DX[d] * ts * 0.34, cy + DY[d] * ts * 0.34, d, 4.5, '#38bdf8')
    } else if (t.type === 'bridge') {
      rRect(px + 2, py + 2, ts - 4, ts - 4, 6)
      c.fillStyle = '#131d2f'
      c.fill()
      c.strokeStyle = '#475569'
      c.lineWidth = 1.4
      c.stroke()
      const hH = ts * 0.28,
        vW = ts * 0.34
      c.fillStyle = 'rgba(245,158,11,0.35)'
      c.fillRect(px + 2, cy - hH / 2, ts - 4, hH)
      c.strokeStyle = '#f59e0b'
      c.lineWidth = 1.8
      c.strokeRect(px + 2, cy - hH / 2, ts - 4, hH)
      c.fillStyle = '#0f172a'
      c.fillRect(cx - vW / 2 - 1, py + 2, vW + 2, ts - 4)
      c.strokeStyle = '#60a5fa'
      c.lineWidth = 1.8
      c.strokeRect(cx - vW / 2, py + 2, vW, ts - 4)
    } else if (t.type === 'cell') {
      rRect(px + 2, py + 2, ts - 4, ts - 4, 7)
      c.fillStyle = '#0f241f'
      c.fill()
      c.strokeStyle = '#a3e635'
      c.lineWidth = 1.8
      c.stroke()
      c.fillStyle = 'rgba(163,230,53,0.22)'
      c.fillRect(px + 5, py + ts * 0.52, ts - 10, ts * 0.34)
      // Electrodes (- left, + right)
      c.fillStyle = '#94a3b8'
      c.fillRect(px + 8, py + 7, 4, ts * 0.44)
      c.fillStyle = '#fb923c'
      c.fillRect(px + ts - 12, py + 7, 4, ts * 0.44)
      c.fillStyle = '#ecfccb'
      c.font = '800 9.5px sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText('电槽', cx, cy + ts * 0.16)
      miniArrow(cx + DX[d] * ts * 0.36, cy + DY[d] * ts * 0.36, d, 4.5, '#38bdf8')
    } else if (t.type === 'membrane') {
      c.drawImage(getBuildingSprite(t.type), px, py, ts, ts)
      miniArrow(cx + DX[d] * ts * 0.36, cy + DY[d] * ts * 0.36, d, 4.5, '#9cfff3')
    } else if (t.type === 'solar' || t.type === 'heat_exchanger') {
      c.drawImage(getBuildingSprite(t.type), px, py, ts, ts)
    } else if (t.type === 'terminal' || t.type === 'relay') {
      c.drawImage(getBuildingSprite(t.type), px, py, ts, ts)
      c.fillStyle = t.type === 'terminal' ? '#facc15' : '#38bdf8'
      c.font = '800 13px sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(t.type === 'terminal' ? 'ϟ' : '◎', cx, cy + 1)
    } else {
      // Match the toolbar when the building has a vector symbol.
      const styles: Record<string, { bg: string; bd: string; col: string; ch: string }> = {
        assembler: { bg: '#1e293b', bd: '#38bdf8', ch: '装', col: '#e0f2fe' },
        splitter: { bg: '#312e81', bd: '#818cf8', ch: '分', col: '#e0e7ff' },
        merger: { bg: '#312e81', bd: '#818cf8', ch: '合', col: '#e0e7ff' },
        storage: { bg: '#1e293b', bd: '#94a3b8', ch: '箱', col: '#e2e8f0' },
        compressor: { bg: '#292012', bd: '#f59e0b', ch: '压', col: '#fde68a' },
        regulator: { bg: '#0f2922', bd: '#34d399', ch: '减', col: '#a7f3d0' },
        heat_pipe: { bg: '#3b150c', bd: '#f97316', ch: '导', col: '#fdba74' },
        steam_trap: { bg: '#0f2937', bd: '#38bdf8', ch: '疏', col: '#bae6fd' },
        vent: { bg: '#1e293b', bd: '#94a3b8', ch: '排', col: '#cbd5e1' },
      }
      const st = styles[t.type] || { bg: '#1e293b', bd: '#64748b', ch: t.name.slice(0, 2), col: '#e2e8f0' }
      rRect(px + 3, py + 3, ts - 6, ts - 6, 7)
      c.fillStyle = st.bg
      c.fill()
      c.strokeStyle = st.bd
      c.lineWidth = 1.8
      c.stroke()
      const symbol = buildingSymbols[t.type]
      if (symbol) {
        c.save()
        c.translate(px + ts * 0.2, py + ts * 0.2)
        c.scale(ts / 40, ts / 40)
        c.lineJoin = 'round'
        c.lineCap = 'round'
        c.strokeStyle = st.col
        c.lineWidth = 1.8
        c.stroke(new Path2D(symbol))
        c.restore()
      } else {
        c.fillStyle = st.col
        c.font = '800 10.5px sans-serif'
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.fillText(st.ch, cx, cy)
      }
      if (typeof t.dir === 'number' && !['storage', 'vent'].includes(t.type)) {
        miniArrow(cx + DX[d] * ts * 0.34, cy + DY[d] * ts * 0.34, d, 4.5, '#fbbf24')
      }
    }

    if (t.heatPortMask) {
      for (const side of DIRECTIONS) {
        if (!(t.heatPortMask & (1 << side))) continue
        const x = cx + DX[side] * (ts / 2 - 3)
        const y = cy + DY[side] * (ts / 2 - 3)
        const w = DX[side] ? 5 : ts * 0.38
        const h = DY[side] ? 5 : ts * 0.38
        c.fillStyle = '#ffae42'
        c.fillRect(x - w / 2, y - h / 2, w, h)
        c.lineWidth = 1
        c.strokeStyle = '#451c08'
        c.strokeRect(x - w / 2, y - h / 2, w, h)
      }
    }

    // Selection highlight ring
    if ((t.type === 'membrane' || t.type === 'cell') && t.gOut !== undefined)
      miniArrow(cx + DX[t.gOut] * ts * 0.36, cy + DY[t.gOut] * ts * 0.36, t.gOut, 4.5, '#ffc274')
    if (idx === selIdx) {
      rRect(px + 1, py + 1, ts - 2, ts - 2, 7)
      c.strokeStyle = '#38bdf8'
      c.lineWidth = 2.6
      c.stroke()
    }
  })
  c.restore()
  return { offX, offY, ts }
}

export function bindGuideBlueprintCanvas(bp: Blueprint) {
  const box = document.getElementById('guideBpBox')
  const canvas = document.querySelector<HTMLCanvasElement>('#guideBpCanvas')
  const inspect = document.getElementById('guideBpInspect')
  if (!box || !canvas || !bp) return
  box.addEventListener('click', (e) => e.stopPropagation())
  let selected = -1
  let lay = drawMiniMapBlueprint(canvas, bp)
  let width = canvas.clientWidth
  const resize = new ResizeObserver(() => {
    if (!canvas.isConnected) return resize.disconnect()
    if (!canvas.clientWidth || width === canvas.clientWidth) return
    width = canvas.clientWidth
    lay = drawMiniMapBlueprint(canvas, bp, selected)
  })
  resize.observe(canvas)
  canvas.addEventListener('click', (e) => {
    e.stopPropagation()

    const rect = canvas.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    const col = Math.floor((mx - lay.offX) / lay.ts)
    const row = Math.floor((my - lay.offY) / lay.ts)
    const idx = (bp.tiles || []).findIndex((t) => t.c === col && t.r === row)
    if (idx < 0) return
    sfxRotate()
    selected = idx
    lay = drawMiniMapBlueprint(canvas, bp, selected)
    const tile = requiredAt(bp.tiles, idx)
    if (inspect) {
      inspect.innerHTML =
        `<span class="bp-inspect-name">${tile.name}</span>` +
        (tile.state
          ? `<span class="bp-inspect-state">${tile.state}</span>`
          : `<span style="color:#93a4c3;font-size:10.5px;">标准默认状态</span>`)
    }
  })
}
