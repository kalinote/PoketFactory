import { game } from '@/app/session'
import { loadGame, saveGame } from '@/persistence/local'
import { randomSeedString } from '@/core/random'
import { renderTankObserveView } from '@/ui/inspector/observeTank'
import { render } from '@/rendering/renderer'
import { resizeCanvas } from '@/rendering/camera'
import { selectTool } from '@/ui/toolbar'
import { setupStarterFactory } from '@/world/starter'
import { stageWrap } from '@/rendering/surface'
import { stepParticles } from '@/rendering/particles'
import { stepSimulation } from '@/simulation/step'
import { updateHUD } from '@/ui/hud'

// ===== Main Loop =====
let rafId = null

let lastFrame = 0

const FIXED_SIM_DT = 1 / 30

let simAccum = 0

function loop(ts) {
  try {
    if (!lastFrame) lastFrame = ts
    const rawDt = Math.min(0.1, Math.max(0, (ts - lastFrame) / 1000))
    lastFrame = ts

    if (!game.runtime.paused) {
      simAccum = Math.min(
        simAccum + rawDt * game.runtime.speedMult,
        FIXED_SIM_DT * 6 * Math.max(1, game.runtime.speedMult),
      )
      let steps = 0
      const maxSteps = 6 * Math.max(1, game.runtime.speedMult)
      while (simAccum >= FIXED_SIM_DT && steps < maxSteps) {
        stepSimulation(game, FIXED_SIM_DT)
        simAccum -= FIXED_SIM_DT
        steps++
      }
    } else {
      simAccum = 0
    }
    stepParticles(Math.min(0.05, rawDt))
    render()
    renderTankObserveView(Math.min(0.05, rawDt))
  } catch (err) {
    console.error('[loop]', err)
  } finally {
    rafId = requestAnimationFrame(loop)
  }
}

let stageResizeObserver = null

export function startGame() {
  window.addEventListener('resize', resizeCanvas)
  if (!loadGame(game)) {
    setupStarterFactory(game, randomSeedString(game))
    saveGame(game)
  }
  selectTool('pan')
  updateHUD()
  resizeCanvas()
  if (typeof ResizeObserver !== 'undefined' && !stageResizeObserver) {
    stageResizeObserver = new ResizeObserver(() => resizeCanvas())
    stageResizeObserver.observe(stageWrap)
  }
  if (rafId) cancelAnimationFrame(rafId)
  lastFrame = 0
  simAccum = 0
  rafId = requestAnimationFrame(loop)
}
