import { expect, test } from 'vitest'
import { profileLabels } from '@/rendering/route-section'

test('立管只标注两岸和拐点，平底反拖不跳格', () => {
  const points = [0, -1, -2, -3, -4, -5, -6, -4, -3, -2, -1, 0].map((z, i) => ({
    x: [0, 1, 2, 2, 2, 3, 3, 4, 4, 4, 5, 6][i]!,
    y: 0,
    z,
  }))
  expect([...profileLabels(points)]).toEqual([0, 6, 11])
  const plain = [0, 0, 1, 1, 2, 2, 2, 3, 3].map((z, x) => ({ x, y: 0, z }))
  expect([...profileLabels(plain)]).toEqual([0, 8])
  const trench = [0, -1, -2, -2, -2, -2, -1, 0].map((z, x) => ({ x, y: 0, z }))
  const marked = (path: typeof trench) => [...profileLabels(path)].map((i) => path[i]!.x)
  expect(marked(trench)).toEqual([0, 3, 7])
  expect(marked(trench.reverse())).toEqual([7, 3, 0])
})
