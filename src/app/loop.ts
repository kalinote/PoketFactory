import { refreshProjects } from '@/ui/projects'
import { updateSelection } from '@/ui/selection'
import { refreshWorkshop } from '@/ui/space/panel'
import { refreshAirPanel } from '@/ui/air'
import { frameStarter, frameStructures } from '@/ui/guidance'
import { createFrameClock, FIXED_SIM_DT } from '@/app/clock'
import { game } from '@/app/session'
import { randomSeedString } from '@/core/random'
import { loadGame, saveGame } from '@/persistence/local'
import { refreshCanvasDensity, resizeCanvas } from '@/rendering/camera'
import { FrameDensity } from '@/rendering/frame-density'
import { pixelRatio } from '@/rendering/detail'
import { ui } from '@/ui/state'
import { stepParticles } from '@/rendering/particles'
import { render } from '@/rendering/renderer'
import { stageWrap } from '@/rendering/surface'
import { stepSimulation } from '@/simulation/step'
import { updateHUD } from '@/ui/hud'
import { renderBuildingStatsChart } from '@/ui/inspector/chart'
import { renderObservation } from '@/ui/inspector/observation'
import { selectTool } from '@/ui/toolbar'
import { setupStarterFactory } from '@/world/starter'

function resize() {
  resizeCanvas()
  renderBuildingStatsChart()
  render()
}

export function startGame() {
  const fresh = !loadGame(game, true)
  if (fresh) {
    setupStarterFactory(game, randomSeedString(game), undefined, true)
    saveGame(game)
  }
  selectTool('pan')
  updateHUD()
  resize()
  if (fresh) frameStarter()
  else frameStructures()
  window.addEventListener('resize', resize)
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null
  observer?.observe(stageWrap)
  const quality = new FrameDensity()
  let density = window.devicePixelRatio

  const advance = createFrameClock()
  function frame(timestamp: number) {
    try {
      // Some browsers silently change screen density without a resize or
      // media-query notification. Keep the CSS camera and selection intact.
      if (density !== window.devicePixelRatio) {
        density = window.devicePixelRatio
        renderBuildingStatsChart()
      }
      const full = pixelRatio(ui.viewW, ui.viewH, density)
      const target = quality.sample(timestamp, full, game.runtime.paused || document.hidden)
      if (target !== ui.dpr) refreshCanvasDensity(target)
      const { steps, visualDt } = advance(timestamp, game.runtime)
      for (let i = 0; i < steps; i++) stepSimulation(game, FIXED_SIM_DT)
      // Let placement and refund effects finish even while the factory is paused.
      stepParticles(visualDt)
      render(visualDt)
      refreshAirPanel(timestamp)
      refreshWorkshop(timestamp)
      updateSelection(timestamp)
      refreshProjects(timestamp)
      renderObservation(visualDt)
    } catch (error) {
      console.error('[loop]', error)
    } finally {
      frameId = requestAnimationFrame(frame)
    }
  }
  let frameId = requestAnimationFrame(frame)
  return () => {
    cancelAnimationFrame(frameId)
    observer?.disconnect()
    window.removeEventListener('resize', resize)
  }
}
