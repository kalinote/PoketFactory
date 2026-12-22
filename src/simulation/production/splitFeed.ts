import type { Building } from '@/core/types/building'
import { splitPaths, splitStage } from '@/data/electrochem'

// waterInL is the legacy single-feed volume, including in PF v1–6.
export function fillSplitFeed(b: Building<'electrolyzer'>, key: string, amount: number, preview = false) {
  if (!splitPaths.some((p) => p.feed === key)) return 0
  if ((b.waterInL > 1e-8 || b.pendingGas) && (b.feedId ?? 'water') !== key) return 0
  const accepted = Math.max(0, Math.min(amount, splitStage.capacity - b.waterInL))
  if (!preview && accepted > 0) {
    b.feedId = key
    b.waterInL += accepted
  }
  return accepted
}
