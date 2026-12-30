import type { Trial } from '@/core/types/engineering'
import type { Space } from '@/core/types/space'
export const distill = (p: Trial) => p.kind === 'first' || p.kind === 'purify'
export function produced(s: Space, cell: number, species: string, n: number, rule?: string) {
  for (const p of s.projects ?? []) {
    if (p.done || p.invalid || p.recorded) continue
    if (distill(p) && !rule && cell === s.process?.splitter && p.target === species) p.created += n
    if (p.kind === 'guard' && cell === p.source && p.target === species) p.created += n
    if (p.kind === 'convert' && cell === p.source && p.rule === rule && species === p.target) p.created -= n
  }
}
