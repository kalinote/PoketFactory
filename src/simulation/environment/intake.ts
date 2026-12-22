import type { GameState } from '@/core/types/game'
import {
  COLS,
  DX,
  DY,
  INTAKE_BASE_RPM,
  INTAKE_MAX_RPM,
  INTAKE_MIN_RPM,
  INTAKE_RATE_LS,
  ROWS,
} from '@/data/balance'
import { sampleMedium, replenish, scaleMixture } from './media'
import { pushFluidToTarget } from '@/simulation/fluid/transfer'
import { recordBuildingWork } from '@/simulation/telemetry'
import { getBuildingAt, inBounds } from '@/world/grid'

export function updateIntakes(game: GameState, dt: number) {
  // Pass 2a: Air Intake Blowers pump atmospheric O2 into adjacent container OR blow directly into environment to accelerate diffusion
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const b = getBuildingAt(game, x, y)
      if (!b || b.type !== 'intake') continue
      const pFactor = b.powered ? b.powerRatio : 0
      const targetRpm =
        typeof b.targetRpm === 'number'
          ? Math.max(INTAKE_MIN_RPM, Math.min(INTAKE_MAX_RPM, b.targetRpm))
          : Math.max(
              INTAKE_MIN_RPM,
              Math.min(INTAKE_MAX_RPM, Math.round((b.speedMult || 1) * INTAKE_BASE_RPM)),
            )
      b.targetRpm = targetRpm
      b.speedMult = targetRpm / INTAKE_BASE_RPM
      const desiredRpm = targetRpm * pFactor
      const curRpm = typeof b.actualRpm === 'number' ? b.actualRpm : 0
      let nextRpm = curRpm + (desiredRpm - curRpm) * Math.min(1, 5.0 * dt)
      if (desiredRpm <= 0 && nextRpm < 1) nextRpm = 0
      b.actualRpm = nextRpm
      const effSp = nextRpm / INTAKE_BASE_RPM

      let working = false
      let blowingEnv = false
      let flowSLs = 0
      if (effSp > 0.01) {
        const mixed = b.blowMode === 'mixed'
        const forceEnv = b.blowMode === 'env'
        const nx = x + DX[b.dir]
        const ny = y + DY[b.dir]
        let pushed = 0
        if (!forceEnv && inBounds(nx, ny)) {
          const air = sampleMedium(game, x, y)
          const oxygen = air.fractions.o2 ?? 0
          // The existing blower concentrates oxygen. Clean air preserves
          // its nominal output. Mixed mode samples the whole local parcel.
          const amt = INTAKE_RATE_LS * effSp * dt * (mixed ? 1 : Math.min(1, oxygen / 0.21))
          pushed = pushFluidToTarget(
            game,
            nx,
            ny,
            b.dir,
            mixed ? scaleMixture(air.fractions, amt) : { o2: amt },
            amt,
            air.temp,
            'low',
            1.2,
          )
          if (pushed > 1e-5) {
            replenish(game, x, y, mixed ? pushed : pushed / oxygen)
            working = true
            flowSLs = dt > 1e-5 ? pushed / dt : 0
          }
        }
        if (forceEnv || (!mixed && pushed <= 1e-5)) {
          blowingEnv = true
          working = true
          flowSLs = INTAKE_RATE_LS * effSp
          const reach = effSp >= 3.2 ? 5 : effSp >= 1.6 ? 4 : 3
          for (let k = 0; k <= reach; k++) {
            const tx = x + DX[b.dir] * k
            const ty = y + DY[b.dir] * k
            if (!inBounds(tx, ty)) break
            const boost = (k === 0 ? 0.7 : Math.max(0.28, 1.25 - 0.18 * (k - 1))) * effSp
            const speeds = game.world.envWindBoost[ty]
            const angles = game.world.envWindDir[ty]
            if (speeds && angles && boost > (speeds[tx] ?? 0)) {
              speeds[tx] = boost
              angles[tx] = b.dir
            }
          }
        }
      }
      b.blowingEnv = blowingEnv
      b.lastFlowSLs = +flowSLs.toFixed(1)
      const tag = !b.powered
        ? '未供电'
        : pFactor <= 0
          ? '电网停电'
          : blowingEnv
            ? pFactor < 1
              ? '环境鼓风(低电)'
              : '环境鼓风(加速散热)'
            : working
              ? pFactor < 1
                ? '电力不足'
                : b.blowMode === 'mixed'
                  ? '混合进气中'
                  : '管道供氧中'
              : b.blowMode === 'mixed'
                ? '接低压管道或气体分离阀'
                : '待机'
      recordBuildingWork(b, dt * pFactor, working && pFactor > 0, tag)
    }
  }
}
