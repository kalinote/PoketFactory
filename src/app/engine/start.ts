import { ProductionPace } from '../clock'
import { bindSimulation, game, stream } from '../session'
import { onSaveRequest, saveGame } from '@/persistence/local'
import { SimulationBridge } from './bridge'
import type { Verb } from './protocol'
import SolverWorker from './solver.worker?worker&inline'

// Input validation and placement previews stay synchronous. The bridge
// seals each draft on the committed step before it can be persisted.
export function connectSimulation() {
  const notice = document.createElement('div')
  notice.className = 'engine-waiting'
  notice.setAttribute('role', 'status')
  notice.hidden = true
  notice.textContent = '等待工厂确认操作…'
  document.body.appendChild(notice)
  const stage = document.getElementById('stageWrap')!
  const speed = document.getElementById('btnSpeed')!
  const pace = new ProductionPace()
  let space = game.world.space
  const reset = () => pace.reset()
  document.addEventListener('visibilitychange', reset)
  let actual = ''
  function showRate(value: string) {
    if (value === actual) return
    actual = value
    if (value) {
      speed.dataset.pace = value
      speed.title = '切换速度 · 实际 ' + value
      speed.setAttribute('aria-label', '切换速度，设定 ' + game.runtime.speedMult + '×，实际 ' + value)
    } else {
      delete speed.dataset.pace
      speed.title = '切换速度'
      speed.removeAttribute('aria-label')
    }
  }
  const engine = new SimulationBridge({
    game,
    stream,
    worker: () => new SolverWorker(),
    pendingChanged: (pending) => stage.setAttribute('aria-busy', String(pending)),
    save: (replace) => {
      saveGame(game, replace)
    },
    failed: () => {
      game.emit({ type: 'storage', status: 'protected' })
      game.emit({ type: 'toast', message: '模拟已暂停，未覆盖本地存档。请导出备份或重新载入。' })
    },
  })
  bindSimulation(engine)
  const emit = game.emit
  let action: Verb = 'configure'
  game.emit = (event) => {
    if (!engine.publishing) {
      if (event.type === 'terrain' || event.type === 'place' || event.type === 'demolish') action = event.type
      if (event.type === 'order') action = 'contract'
    }
    emit(event)
  }
  const unbind = onSaveRequest(game, (replace, sync) => {
    const queued = engine.edit(action, !sync, replace)
    action = 'configure'
    return queued
  })
  const hide = () => engine.checkpointNow()
  window.addEventListener('pagehide', hide)
  return {
    frame(steps: number) {
      engine.frame(steps, document.hidden)
      const waiting = engine.pending > 0 && engine.waiting
      if (notice.hidden === waiting) notice.hidden = !waiting
      if (space !== game.world.space) {
        space = game.world.space
        pace.reset()
      }
      const { paused, speedMult } = game.runtime
      showRate(pace.sample(performance.now(), engine.step, document.hidden || paused ? 0 : speedMult))
    },
    stop() {
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', reset)
      showRate('')
      engine.checkpointNow()
      engine.stop()
      game.emit = emit
      bindSimulation()
      unbind()
      notice.remove()
    },
  }
}
