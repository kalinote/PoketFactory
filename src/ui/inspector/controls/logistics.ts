import { game } from '@/app/session'
import { sfxDemolish, sfxRotate } from '@/audio/effects'
import { PACKER_DEFAULT_COUNT, PACKER_DEFAULT_INTERVAL, PACKER_MAX_ITEMS } from '@/data/balance'
import { MERGER_MODES } from '@/data/buildings'
import { saveGame } from '@/persistence/local'
import { createSliderInputControl } from '@/ui/controls/slider'
import { showToast } from '@/ui/hud'
import { ui } from '@/ui/state'

import type { Building } from '@/core/types/building'
import type { ControlContext } from './context'

export function addStorageControls(b: Building<'storage'>, { controls, refresh }: ControlContext) {
  const pauseBtn = document.createElement('button')
  pauseBtn.className = 'mini-btn' + (b.outPaused ? ' selected' : '')
  pauseBtn.textContent = b.outPaused ? '▶ 恢复输出' : '⏸ 暂停输出'
  pauseBtn.addEventListener('click', () => {
    b.outPaused = !b.outPaused
    sfxRotate()
    saveGame(game)
    refresh()
  })
  controls.appendChild(pauseBtn)

  const clearBtn = document.createElement('button')
  clearBtn.className = 'mini-btn danger'
  clearBtn.style.marginLeft = '0'
  clearBtn.textContent = '🗑️ 一键清空全部'
  clearBtn.addEventListener('click', () => {
    if (b.items.length === 0) {
      showToast('缓存箱当前为空')
      return
    }
    const removed = b.items.length
    b.items = []
    ui.storageCustomItemKey = null
    ui.storageLastSig = ''
    sfxDemolish()
    saveGame(game)
    refresh()
    showToast(`已一键删除全部 ${removed} 个物品`)
  })
  controls.appendChild(clearBtn)
}

export function addPackerControls(b: Building<'packer'>, { controls, refresh }: ControlContext) {
  const isUnpack = b.mode === 'unpack'
  const modeBtn = document.createElement('button')
  modeBtn.className = 'mini-btn selected'
  modeBtn.textContent = isUnpack ? '📂 当前: 解包模式 (点切换打包)' : '📦 当前: 打包模式 (点切换解包)'
  modeBtn.addEventListener('click', () => {
    b.mode = isUnpack ? 'pack' : 'unpack'
    b.packTimer = 0
    sfxRotate()
    saveGame(game)
    refresh()
  })
  controls.appendChild(modeBtn)

  if (!isUnpack) {
    const isTimer = b.packPolicy === 'timer'
    const polCountBtn = document.createElement('button')
    polCountBtn.className = 'mini-btn' + (!isTimer ? ' selected' : '')
    polCountBtn.textContent = '🔢 定量发包'
    polCountBtn.addEventListener('click', () => {
      b.packPolicy = 'count'
      b.packTimer = 0
      sfxRotate()
      saveGame(game)
      refresh()
    })
    controls.appendChild(polCountBtn)

    const polTimerBtn = document.createElement('button')
    polTimerBtn.className = 'mini-btn' + (isTimer ? ' selected' : '')
    polTimerBtn.textContent = '⏱️ 定时发包'
    polTimerBtn.addEventListener('click', () => {
      b.packPolicy = 'timer'
      b.packTimer = 0
      sfxRotate()
      saveGame(game)
      refresh()
    })
    controls.appendChild(polTimerBtn)

    if (isTimer) {
      const curIv = Number(b.packIntervalSec) || PACKER_DEFAULT_INTERVAL
      controls.appendChild(
        createSliderInputControl({
          label: '⏱️ 发包周期',
          unit: 's',
          min: 0.5,
          max: 30,
          step: 0.5,
          value: curIv,
          actualId: 'inspActualPackerTimer',
          actualText: `已装 ${(b.buf || []).length}/${PACKER_MAX_ITEMS} · 周期 ${curIv}s`,
          title: '定时发包周期（有货时按固定周期发包；满16个堵塞等待到时；无货不发包）',
          onChange: (val, isCommit) => {
            b.packIntervalSec = Math.max(0.5, Math.min(30, Math.round(val * 2) / 2))
            const actEl = document.getElementById('inspActualPackerTimer')
            if (actEl) {
              const n = (b.buf || []).length
              const rem =
                n > 0 ? ` · 剩 ${Math.max(0, b.packIntervalSec - (b.packTimer || 0)).toFixed(1)}s` : ''
              actEl.textContent = `已装 ${n}/${PACKER_MAX_ITEMS} · 周期 ${b.packIntervalSec}s${rem}`
            }
            if (isCommit) saveGame(game)
          },
        }),
      )
    } else {
      const curCnt = Math.max(
        1,
        Math.min(PACKER_MAX_ITEMS, Math.round(b.packTargetCount || PACKER_DEFAULT_COUNT)),
      )
      controls.appendChild(
        createSliderInputControl({
          label: '🔢 定量数量',
          unit: '个',
          min: 1,
          max: PACKER_MAX_ITEMS,
          step: 1,
          value: curCnt,
          actualId: 'inspActualPackerCount',
          actualText: `已装 ${(b.buf || []).length}/${curCnt} 个`,
          title: '每次凑齐设定数量后自动打包发出（最多 16 个）',
          onChange: (val, isCommit) => {
            b.packTargetCount = Math.max(1, Math.min(PACKER_MAX_ITEMS, Math.round(val)))
            const actEl = document.getElementById('inspActualPackerCount')
            if (actEl) actEl.textContent = `已装 ${(b.buf || []).length}/${b.packTargetCount} 个`
            if (isCommit) saveGame(game)
          },
        }),
      )
    }
  }

  const clrP = document.createElement('button')
  clrP.className = 'mini-btn'
  clrP.textContent = '🗑️ 清空缓存'
  clrP.addEventListener('click', () => {
    b.buf = []
    b.outQueue = []
    b.packTimer = 0
    sfxRotate()
    saveGame(game)
    refresh()
  })
  controls.appendChild(clrP)
}

export function addBottlerControls(b: Building<'bottler'>, { controls, refresh }: ControlContext) {
  const isEmpty = b.mode === 'empty'
  const modeBtn = document.createElement('button')
  modeBtn.className = 'mini-btn selected'
  modeBtn.textContent = isEmpty ? '💧 当前: 卸罐模式 (罐→管道)' : '🧴 当前: 灌装模式 (管道→罐)'
  modeBtn.addEventListener('click', () => {
    b.mode = isEmpty ? 'fill' : 'empty'
    sfxRotate()
    saveGame(game)
    refresh()
  })
  controls.appendChild(modeBtn)

  const clrB = document.createElement('button')
  clrB.className = 'mini-btn'
  clrB.textContent = '🗑️ 清空缓存'
  clrB.addEventListener('click', () => {
    b.fluids = {}
    b.outQueue = []
    sfxRotate()
    saveGame(game)
    refresh()
  })
  controls.appendChild(clrB)
}

export function addMergerControls(b: Building<'merger'>, { controls, refresh }: ControlContext) {
  MERGER_MODES.forEach((m) => {
    const btn = document.createElement('button')
    btn.className = 'mini-btn' + (b.mode === m.id ? ' selected' : '')
    btn.textContent = m.short
    btn.title = m.desc
    btn.addEventListener('click', () => {
      if (b.mode !== m.id) {
        b.mode = m.id
        b.syncQueue = []
        sfxRotate()
        saveGame(game)
        refresh()
      }
    })
    controls.appendChild(btn)
  })
}
