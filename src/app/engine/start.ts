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
  document.body.appendChild(notice)
  const stage = document.getElementById('stageWrap')!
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
      const waiting = engine.waiting
      if (notice.hidden === waiting) notice.hidden = !waiting
      if (waiting) {
        const label = engine.pending ? '等待工厂确认操作…' : '工厂运算中…'
        if (notice.textContent !== label) notice.textContent = label
      }
    },
    stop() {
      window.removeEventListener('pagehide', hide)
      engine.checkpointNow()
      engine.stop()
      game.emit = emit
      bindSimulation()
      unbind()
      notice.remove()
    },
  }
}
