import { validCell } from '@/world/space/geometry'
import { validateNetwork, outputs } from '@/simulation/fluid/logic'
import { validStudy } from '@/progression/engineering'
import { waterMount } from '@/world/space/lines'
import { parseSpace, restoreLevels } from '../space'
import { createGame } from '@/core/state'
import { hashSeed, mulberry32 } from '@/core/random'
import { CONTRACT_POOL, ENG_PERKS } from '@/data/stages'
import { getOrderSpec, mapLegacyOrderIndexToStage } from '@/progression/stages'
import { ensureFreeContracts } from '@/progression/contracts'
import { generateMapFromSeed } from '@/world/map'
import { getObstacle, isHub, keyOf, makeEmptyGrid, setBuildingAt } from '@/world/grid'
import { originalAtmosphere } from '@/data/atmosphere'
import { restoreModules } from '../modules'
import { restoreAir } from '../air'
import { restoreParcel } from '../media'
import { migrateMissing, placeMissing } from './missing'
import { parseSave } from './schema'
import { restoreBuilding } from './building'

export function restoreJson(raw: string) {
  const snapshot: unknown = JSON.parse(raw)
  const missing = migrateMissing(snapshot)
  const data = parseSave(snapshot)
  const seed = data.mapSeed?.trim() || 'F-2026'
  const candidate = createGame({ random: mulberry32(hashSeed(seed)) })
  const { world, progress, economy } = candidate
  generateMapFromSeed(candidate, seed, originalAtmosphere(), false, data.mapVersion ?? 1)
  world.mixingTime = data.mixingTime ?? 0
  if (data.envTemp)
    world.envTempGrid = data.envTemp.map((row) => row.map((t) => Math.max(-40, Math.min(1200, t))))
  world.grid = makeEmptyGrid()
  economy.coins = data.coins ?? 120
  economy.deliveredCounts = data.deliveredCounts ?? {}
  economy.deliveredFluids = data.deliveredFluids ?? {}
  candidate.runtime.creativeMode = data.creativeMode ?? false
  progress.orderIndex = data.orderIndex ?? 0
  progress.orderProgress = data.orderProgress ?? 0
  progress.currentOrder = getOrderSpec(progress.orderIndex)
  progress.stageIndex = data.stageIndex ?? mapLegacyOrderIndexToStage(progress.orderIndex)
  progress.stageProg = data.stageProg ?? {}
  progress.activePerks = [...new Set(data.activePerks ?? [])].filter((id) =>
    ENG_PERKS.some((p) => p.id === id),
  )
  progress.selectedContractIdx = data.selectedContractIdx ?? 0
  progress.contractSeq = data.contractSeq ?? 1
  // Use trusted goal templates, including their current labels and predicates.
  for (const contract of data.freeContracts ?? []) {
    const template = CONTRACT_POOL.find((c) => c.label === contract.label)
    if (!template) continue
    progress.freeContracts.push({ ...template, id: contract.id })
    const num = Number(contract.id.replace(/^ct_/, ''))
    if (Number.isSafeInteger(num)) progress.contractSeq = Math.max(progress.contractSeq, num + 1)
  }
  ensureFreeContracts(candidate)
  const space = data.space === undefined ? undefined : parseSpace(candidate, data.space)
  const occupied = new Set<string>()
  for (const record of data.buildings) {
    const { x, y, t } = record
    const key = keyOf(x, y)
    if (occupied.has(key)) throw new Error('建筑坐标重复')
    occupied.add(key)
    const obstacle = getObstacle(candidate, x, y)
    if (
      isHub(candidate, x, y) ||
      (obstacle &&
        !(
          (t === 'pump' || t === 'placeholder' || (space?.hydrology && waterMount(t))) &&
          obstacle === 'water'
        ))
    ) {
      if (space) throw Error('建筑坐标冲突')
      continue
    }
    setBuildingAt(candidate, x, y, restoreBuilding(record))
  }
  if (data.modules !== undefined) restoreModules(candidate, data.modules)
  if (data.atmosphere !== undefined) restoreAir(candidate, data.atmosphere)
  for (const { id, ...p } of data.media ?? []) restoreParcel(candidate, id, p)
  if (space) restoreLevels(candidate, space)
  if (data.studies) {
    if (
      new Set(data.studies.map((p) => p.kind)).size !== data.studies.length ||
      !data.studies.every((p) => validStudy(world.space, p))
    )
      throw Error('工程观测数据无效')
    progress.studies = data.studies
  }
  if (
    data.projects &&
    (data.projects.some(
      (p) =>
        !validCell(world.space, p.source) ||
        (p.recorded && !p.first) ||
        p.start > world.space.elapsed + 1e-6 ||
        (p.kind === 'filter' && p.tags.length !== 2),
    ) ||
      new Set(data.projects.map((p) => p.kind)).size !== data.projects.length)
  )
    throw Error('工程边界无效')
  world.space.projects = data.projects
  world.space.nodes = data.nodes
  const wires = outputs(candidate).flatMap((end) =>
    end.control?.logic ? [{ end, logic: end.control.logic, trip: end.control.trip }] : [],
  )
  validateNetwork(data.nodes ?? [], wires)
  placeMissing(candidate, missing)
  return candidate
}
