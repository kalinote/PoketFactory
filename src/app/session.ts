import { createGame } from '@/core/state'
import { randomStream } from '@/core/random'
import type { SimulationBridge } from './engine/bridge'
import type { Verb } from './engine/protocol'
export const stream = randomStream(Math.floor(Math.random() * 0x100000000))
let engine: SimulationBridge | undefined
export function bindSimulation(next?: SimulationBridge) {
  engine = next
}
export function command(action: Verb = 'configure', persist = false) {
  return engine?.edit(action, persist)
}
export function settled() {
  return engine?.settled()
}
export const game = createGame({
  random: stream.draw,
  storage: {
    getItem(key) {
      return localStorage.getItem(key)
    },
    removeItem(key) {
      localStorage.removeItem(key)
    },
    setItem(key, value) {
      localStorage.setItem(key, value)
    },
  },
})
