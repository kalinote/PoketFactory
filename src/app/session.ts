import { createGame } from '@/core/state'
export const game = createGame({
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
