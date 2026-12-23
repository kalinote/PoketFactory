import layers from '../../../docs/examples/mat-layers.txt?raw'
import casting from '../../../docs/examples/mat-casting.txt?raw'
import distil from '../../../docs/examples/mat-distil.txt?raw'
import salt from '../../../docs/examples/mat-salt.txt?raw'
import pool from '../../../docs/examples/z-pool.txt?raw'
import tank from '../../../docs/examples/z-tank.txt?raw'
import boiler from '../../../docs/examples/z-boiler.txt?raw'
import running from '../../../docs/examples/z-running.txt?raw'
import type { Site } from '@/core/types/space'
import { sandbox } from '@/world/space/sandbox'
import { game } from '@/app/session'
import { applyCandidate } from '@/persistence/apply'
import { decodeBody } from '@/persistence/codec/decode'
import { decodeEnvelope } from '@/persistence/codec/envelope'
import { restoreJson } from '@/persistence/json/restore'
import { serializeGame } from '@/persistence/json/serialize'
import { saveGame, SPACE_BACKUP_KEY } from '@/persistence/local'
import { showToast } from '../hud'
export const LAB_BACKUP = 'pocket_factory_z_lab_backup'

interface Experiment {
  name: string
  hint: string
  focus: Site
  save?: string
  liters?: number
}
export const experiments = new Map<number, Experiment>([
  [0, { name: '水池 · 挖坑与连通', hint: '点选坑底查看水深', focus: { x: 14, y: 20, z: -1 }, save: pool }],
  [1, { name: '储罐 · 加压与排气', hint: '到 Z+3 查看排气阀', focus: { x: 15, y: 21, z: 0 }, save: tank }],
  [2, { name: '锅炉 · 冷态启动', hint: 'Z−1 供热 · Z+2 带载', focus: { x: 14, y: 20, z: 0 }, save: boiler }],
  [
    6,
    {
      name: '锅炉 · 已预热带载',
      hint: 'Z+2 排汽 · 负载 10 kW',
      focus: { x: 14, y: 20, z: 2 },
      save: running,
    },
  ],
  [
    7,
    {
      name: '分层取料 · 高低双口',
      hint: '西口取下层，东口取上层 · 改孔高可换料',
      focus: { x: 14, y: 20, z: 0 },
      save: layers,
    },
  ],
  [
    8,
    {
      name: '蒸馏 · 观察首批冷凝液',
      hint: '运行约 15 秒，对照左右两格的物质的量',
      focus: { x: 15, y: 20, z: 0 },
      save: distil,
      liters: 100,
    },
  ],
  [
    9,
    {
      name: '铸造 · 冻堵与疏通',
      hint: '先看东口堵塞，再打开底面导热接头',
      focus: { x: 14, y: 20, z: 0 },
      save: casting,
      liters: 100,
    },
  ],
  [
    10,
    {
      name: '结晶 · 蒸发后再补液',
      hint: '等晶体出现，关底部热桥，降温后补水',
      focus: { x: 14, y: 20, z: 0 },
      save: salt,
      liters: 100,
    },
  ],
  [5, { name: '空白实验场 · 从零搭建', hint: '空白实验场 · 每格 1,000 L', focus: { x: 14, y: 20, z: 0 } }],
])
let loading = false
const labFlag = LAB_BACKUP + '_active'
export async function loadSample(index: number) {
  const sample = experiments.get(index)
  const creating = !!sample
  if (!sample && index !== 3 && index !== 4) return false
  if (
    loading ||
    !confirm(creating ? '载入可拆改的实验世界？当前工厂会保留在实验备份中。' : '载入备份？当前进度会被替换。')
  )
    return false
  if (!game.storage || game.runtime.saveStatus === 'protected') {
    showToast('本地存档受保护，请先导出备份')
    return false
  }
  loading = true
  const oldWorld = game.world.space
  try {
    const next = sample
      ? sample.save
        ? decodeBody(await decodeEnvelope(sample.save.trim())).candidate
        : sandbox()
      : restoreJson(game.storage.getItem(index === 3 ? LAB_BACKUP : SPACE_BACKUP_KEY) ?? '')
    if (sample) next.world.space.enabled = true
    if (oldWorld !== game.world.space) return false
    const old = game.storage.getItem(LAB_BACKUP)
    const lab =
      game.storage.getItem(labFlag) === '1' &&
      game.runtime.creativeMode &&
      game.world.space.liters !== undefined
    if (!old || (!lab && creating)) {
      const snapshot = JSON.stringify(serializeGame(game))
      restoreJson(snapshot)
      game.storage.setItem(LAB_BACKUP, snapshot)
    }
    // Persist the validated candidate before replacing the live world.
    // The previous save survives a storage quota error.
    if (!saveGame({ ...next, storage: game.storage })) {
      showToast('空间不足，未替换当前工厂')
      return false
    }
    applyCandidate(game, next)
    try {
      game.storage.setItem(labFlag, creating ? '1' : '0')
    } catch {
      /* backup remains available */
    }
    game.emit({ type: 'hud' })
    game.emit({ type: 'restored' })
    showToast(sample?.hint ?? '已恢复工厂')
    return true
  } catch {
    showToast('存档或备份不可用，未载入')
    return false
  } finally {
    loading = false
  }
}
