import { game } from '@/app/session'
import { getBridgeAxisInfo } from '@/buildings/connections'
import { isBelt } from '@/buildings/guards'
import { isPortClosed } from '@/buildings/masks'
import { getGasSepOutMask, getPortFilterList } from '@/buildings/ports'
import { DIRECTIONS } from '@/core/directions'
import { streamText } from '../heat'
import { formatPower } from '@/core/format'
import type { Building } from '@/core/types/building'
import {
  AMBIENT_TEMP,
  DIR_ARROWS,
  INTAKE_BASE_RPM,
  MINER_TIME,
  PACKER_DEFAULT_COUNT,
  PACKER_DEFAULT_INTERVAL,
  PACKER_MAX_ITEMS,
} from '@/data/balance'
import { FLUIDS } from '@/data/fluids'
import { ITEMS } from '@/data/items'
import { evalSolidEntity } from '@/simulation/chemistry/materials'
import { sampleMedium } from '@/simulation/environment/media'
import { getEnvWindSpeed } from '@/simulation/environment/temperature'
import { getFluidMapKind, getFluidTotal } from '@/simulation/fluid/properties'
import { getOre } from '@/world/grid'

import { type ObservationFrame } from './callout'

export function drawEquipmentView(b: Building, { ctx, W, H, gx, gy, t, setFooter }: ObservationFrame) {
  const cx = W / 2,
    cy = H / 2 - 4
  if (b.type === 'heat_exchanger' && b.isolated) {
    // Keep the two channels visually distinct, including their flow directions.
    ctx.save()
    ctx.lineCap = 'round'
    ctx.textAlign = 'center'
    ctx.font = '700 12px sans-serif'
    for (const axis of [0, 1]) {
      const stream = b.channels?.[axis]
      const color = axis === 0 ? '#58bfee' : '#ffab75'
      const span = axis === 0 ? H / 2 - 44 : W / 2 - 28
      ctx.save()
      ctx.translate(cx, cy)
      if (!axis) ctx.rotate(Math.PI / 2)
      for (const width of [18, 11]) {
        ctx.beginPath()
        ctx.lineWidth = width
        ctx.strokeStyle = width === 18 ? '#111d23' : '#334155'
        ctx.moveTo(-span, 0)
        ctx.lineTo(span, 0)
        ctx.stroke()
      }
      if (stream) {
        ctx.fillStyle = color
        const sign = stream.dir === 2 || stream.dir === 1 ? 1 : -1
        for (let i = 0; i < 8; i++) {
          ctx.beginPath()
          ctx.arc(sign * span * (2 * ((t * 0.55 + i / 8) % 1) - 1), 0, 3, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      ctx.restore()
      ctx.fillStyle = color
      ctx.fillText(
        (axis === 0 ? '南北' : '东西') + ' · ' + (stream ? streamText(stream) : '待流'),
        cx,
        axis === 0 ? 20 : H - 14,
        W - 18,
      )
    }
    ctx.restore()
    setFooter('双流路 · 介质隔离', b.stateTag, b.lastTransferKW.toFixed(1) + ' kW')
    return
  }
  const active =
    ((b.type === 'regulator' || b.type === 'compressor') && !!b.stream) ||
    ('genKW' in b && b.genKW > 0) ||
    (b.type === 'vent' && b.venting) ||
    (b.type === 'steam_trap' && b.draining) ||
    (b.type === 'coal_gen' && b.burning) ||
    ('item' in b && !!b.item) ||
    (b.type === 'bridge' && (b.nsPulse > 0 || b.ewPulse > 0))
  // Inlet & outlet schematic tracks
  ctx.strokeStyle = '#334155'
  ctx.lineWidth = 14
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(24, cy)
  ctx.lineTo(W - 24, cy)
  ctx.stroke()
  if (b.type === 'bridge') {
    ctx.beginPath()
    ctx.moveTo(cx, 24)
    ctx.lineTo(cx, H - 24)
    ctx.stroke()
  }
  // Moving flow particles along horizontal channel
  const flowCol =
    b.type === 'hydro_turbine' || b.type === 'pump' || b.type === 'steam_trap'
      ? '#38bdf8'
      : b.type === 'compressor' ||
          b.type === 'regulator' ||
          b.type === 'heat_exchanger' ||
          b.type === 'heat_pipe'
        ? '#f59e0b'
        : b.type === 'gas_sep' || b.type === 'turbine'
          ? '#a78bfa'
          : '#60a5fa'
  if (active) {
    ctx.fillStyle = flowCol
    for (let i = 0; i < 6; i++) {
      const px = 28 + ((t * 70 + i * ((W - 56) / 6)) % (W - 56))
      ctx.beginPath()
      ctx.arc(px, cy, 3.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  // Central animated core (rotor / fan / gear / bridge cross)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.beginPath()
  ctx.arc(0, 0, 38, 0, Math.PI * 2)
  ctx.fillStyle = '#0f172a'
  ctx.fill()
  ctx.strokeStyle = active ? flowCol : '#475569'
  ctx.lineWidth = 2.4
  ctx.stroke()
  const spin =
    b.type === 'turbine' || b.type === 'hydro_turbine'
      ? t * (0.6 + (b.rotorSpeed || 0) * 9)
      : active
        ? t * 3.5
        : 0
  ctx.rotate(spin)
  ctx.strokeStyle = active ? '#e2e8f0' : '#64748b'
  ctx.lineWidth = 3
  for (const k of DIRECTIONS) {
    const a = (k / 4) * Math.PI * 2
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(Math.cos(a) * 24, Math.sin(a) * 24)
    ctx.stroke()
  }
  ctx.restore()

  // Top & bottom live readouts
  ctx.fillStyle = '#e2e8f0'
  ctx.font = '700 12px sans-serif'
  ctx.textAlign = 'center'
  let topTxt: string, botTxt: string
  if (b.type === 'regulator' || b.type === 'compressor') {
    topTxt = b.type === 'compressor' ? '压缩增压' : b.throttle ? '节流降压' : '做功膨胀'
    botTxt = b.stream ? streamText(b.stream) : b.stateTag
  } else if (b.type === 'turbine' || b.type === 'hydro_turbine') {
    topTxt = `${b.type === 'turbine' ? '气轮转子' : '水轮转子'}转速 ${Math.round((b.rotorSpeed || 0) * 100)}%`
    botTxt = `当前发电：+${formatPower(Math.round(b.genKW || 0))} · 入口 ${Math.round(b.type === 'turbine' ? b.lastInTemp : (b.inTemp ?? AMBIENT_TEMP))}°C / ${(b.lastInPress || 0).toFixed(1)}bar`
    if (b.expander) {
      topTxt = '膨胀级 · ' + formatPower(b.genKW)
      botTxt = b.stream ? streamText(b.stream) : b.stateTag
    }
  } else if (b.type === 'bridge') {
    const ns = getBridgeAxisInfo(game, gx, gy, 0),
      ew = getBridgeAxisInfo(game, gx, gy, 1)
    topTxt = `南北通道(↕)：${ns.label}`
    botTxt = `东西通道(↔)：${ew.label}`
  } else if (b.type === 'gas_sep') {
    const gsOmO = getGasSepOutMask(b)
    const fltO: string[] = []
    for (const d of DIRECTIONS) {
      if (isPortClosed(b, d) || (gsOmO & (1 << d)) === 0) continue
      for (const gk of getPortFilterList(b, d))
        if (FLUIDS[gk]?.kind === 'gas' && !fltO.includes(gk)) fltO.push(gk)
    }
    topTxt =
      fltO.length > 0
        ? `气体过滤：${fltO.map((k) => FLUIDS[k]?.formula ?? k).join(' / ')}`
        : '气体分流（请在接口页配置过滤）'
    botTxt = '仅允许气体出入 · 白名单口出纯气，空过滤口出余气'
  } else if (b.type === 'heat_pipe') {
    topTxt = `导热管核心温度：${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 导热 ${Math.round(b.lastTransferKW || 0)}kW`
    botTxt = '高温→低温高效导热（随距离有热损）· 不传输固体/流体'
  } else if (b.type === 'heat_exchanger') {
    const hxVolO = getFluidTotal(b.fluids || {})
    const hxWbO = getEnvWindSpeed(game, gx, gy)
    topTxt =
      `换热核心：${Math.round(b.temp ?? AMBIENT_TEMP)}°C · 空气 ${Math.round(sampleMedium(game, gx, gy).temp)}°C` +
      (hxWbO > 0.1 ? ` · 风速 ${hxWbO.toFixed(1)}×` : '')
    const hxKindO = getFluidMapKind(b.fluids || {})
    const hxUnitO = hxKindO === 'gas' ? 'SL' : 'L'
    botTxt =
      hxVolO > 0.01
        ? `管程流体：${FLUIDS[b.fluidType ?? '']?.name || ''} ${hxKindO === 'gas' ? hxVolO.toFixed(0) : hxVolO.toFixed(1)}${hxUnitO} · 与外界空气高速换热中`
        : '支持导热与低压气/液通流 · 内部流体与外界高速换热'
  } else if (b.type === 'packer') {
    const isUnpack = b.mode === 'unpack'
    if (isUnpack) {
      topTxt = `模式：解包 · 待输出队列 ${(b.outQueue || []).length} 件`
      botTxt = `从三面接收货包，向 ${DIR_ARROWS[b.dir]} 方向逐件拆出`
    } else if (b.packPolicy === 'timer') {
      const iv = b.packIntervalSec ?? PACKER_DEFAULT_INTERVAL
      topTxt = `模式：定时发包 (${iv}s) · 当前缓存 ${(b.buf || []).length}/${PACKER_MAX_ITEMS} 件`
      botTxt =
        (b.buf || []).length > 0
          ? `距离发包还剩 ${Math.max(0, iv - (b.packTimer || 0)).toFixed(1)}s · 满16件堵塞等待到时`
          : '缓存为空 · 等待来料后开始计时'
    } else {
      const tc = b.packTargetCount ?? PACKER_DEFAULT_COUNT
      topTxt = `模式：定量发包 (${tc}件/包) · 当前缓存 ${(b.buf || []).length}/${tc} 件`
      botTxt = `凑齐 ${tc} 件后打包向 ${DIR_ARROWS[b.dir]} 输出`
    }
  } else if (b.type === 'bottler') {
    const isEmpty = b.mode === 'empty'
    const fMap = b.fluids
    const fTot = getFluidTotal(fMap)
    const fKind = fTot > 0.005 ? getFluidMapKind(fMap) : null
    const amtStr = fKind === 'gas' ? `${Math.round(fTot)}SL` : `${fTot.toFixed(1)}L`
    topTxt = isEmpty
      ? `模式：卸罐 (罐→管道) · 内部缓存 ${fTot > 0.005 ? amtStr : '空'}`
      : `模式：灌装 (管道→罐) · 内部缓存 ${fTot > 0.005 ? amtStr : '空'} (每罐 10L液 / 100SL气)`
    botTxt = isEmpty
      ? `三面接入流体罐，向 ${DIR_ARROWS[b.dir]} 管道排液/排气`
      : `三面吸入管道流体，向 ${DIR_ARROWS[b.dir]} 传送带输出流体罐`
    if (b.sealBar !== undefined) botTxt += ' · 封罐 ' + b.sealBar.toFixed(2) + ' bar'
  } else if (isBelt(b) || b.type === 'splitter' || b.type === 'merger') {
    const held =
      b.type === 'merger'
        ? ['L', 'C', 'R']
            .map((s) => (b.inSlots[s] ? evalSolidEntity(b.inSlots[s]).fullName : null))
            .filter(Boolean)
            .join(' / ')
        : b.item
          ? `${evalSolidEntity(b.item).fullName} (${Math.round(b.item.temp ?? AMBIENT_TEMP)}°C)`
          : '空载'
    topTxt = `当前承载货物：${held || '空载'}`
    botTxt =
      b.type === 'insulated_belt'
        ? `输送方向：${DIR_ARROWS[b.dir]} · 隔热隧道（隔绝外界热交换）`
        : `输送方向：${DIR_ARROWS[b.dir]}`
  } else if (b.type === 'miner') {
    const ore = getOre(game, gx, gy)
    topTxt = ore ? `正在开采：${ITEMS[ore]?.name ?? ore}` : '未置于矿脉上'
    botTxt = b.outputItem
      ? `待输出：${ITEMS[b.outputItem]?.name}`
      : `开采进度 ${Math.round((b.timer / MINER_TIME) * 100)}%`
  } else if (b.type === 'pump' || b.type === 'intake') {
    if (b.type === 'pump') {
      topTxt = '就地取液 · ' + Number((b.lastWaterLS ?? 0).toFixed(2)) + ' L/s'
      botTxt = b.powered ? '供电正常 · 按底层成分取液' : '未供电 · 待机'
    } else {
      const tRpmO = Math.round(
        typeof b.targetRpm === 'number' ? b.targetRpm : (b.speedMult || 1) * INTAKE_BASE_RPM,
      )
      const aRpmO = Math.round(b.actualRpm || 0)
      topTxt = `实际转速 ${aRpmO} / ${tRpmO} RPM · 进风 ${(b.lastFlowSLs || 0).toFixed(0)} SL/s`
      botTxt = b.blowingEnv
        ? '环境鼓风扩散中（风速决定周围散热效率）'
        : b.powered
          ? b.blowMode === 'mixed'
            ? '采集当地混合气体'
            : '向出口管路供氧 (O₂)'
          : '未供电 · 待机'
    }
  } else {
    topTxt = `运行状态：${b.stateTag || (active ? '运转中' : '待机')}`
    botTxt =
      b.type === 'steam_trap'
        ? `排水速率 ${(b.lastDrainLS || 0).toFixed(1)} L/s`
        : b.type === 'vent'
          ? `排气速率 ${(b.ventRate || 0).toFixed(1)} SL/s`
          : ''
  }
  ctx.fillText(topTxt, cx, 24, W - 20)
  if (botTxt) {
    ctx.fillStyle = '#93a4c3'
    ctx.font = '600 10.5px sans-serif'
    ctx.fillText(botTxt, cx, H - 18, W - 20)
  }
  setFooter(
    `<strong>模式：</strong>${b.stateTag || (active ? '运转中' : '待机')}`,
    active ? '运行正常' : '空闲',
    'genKW' in b && b.genKW ? `+${formatPower(Math.round(b.genKW))}` : '',
  )
}
