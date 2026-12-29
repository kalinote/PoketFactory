import type { Space } from '@/core/types/space'
import { solidStock } from '../fluid/solids'
export function takeSolid(s: Space, id: number, key: string, n: number, temp: number) {
  const d = s.deposits.get(id)!
  const amounts = { ...d.amounts }
  const left = amounts[key]! - n
  if (left > 0) amounts[key] = left
  else delete amounts[key]
  if (Object.keys(amounts).length) s.deposits.set(id, solidStock(amounts, temp))
  else s.deposits.delete(id)
}
