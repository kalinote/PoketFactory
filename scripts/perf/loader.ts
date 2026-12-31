import { resolve } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
import ts from 'typescript'
import type * as Scenarios from './scenarios'

// Test-only build transform. No clock reads, profiling arrays or scene loaders in the game.
const targets = new Set([
  'stepSimulation',
  'prepareMachinery',
  'stepMachinery',
  'resetMovement',
  'updateProduction',
  'updateDevices',
  'solveConduction',
  'transferFluids',
  'pumpWater',
  'updatePressure',
  'propagateSpatialPressure',
  'updateIntakes',
  'restingLiquids',
  'restingFloors',
  'sampleAllControls',
  'stepHydraulics',
  'stepPorts',
  'stepLiquids',
  'stepChannels',
  'levelLiquids',
  'fall',
  'relaxSurface',
  'stepSpatialHeat',
  'phaseContact',
  'stepMedia',
  'mixSpatialAir',
  'reactCell',
  'stepEnvironmentTemperature',
  'observeStudies',
  'sampleAllBuildingsTelemetry',
  'render',
  'updateHUD',
  'updateInspectorStatusOnly',
  'refreshWorkshop',
])
export function insertTimers(code: string, id: string) {
  if (!/\/src\/(simulation|rendering|ui|progression|world)\/.+\.ts$/.test(id)) return
  const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest)
  let result = code
  for (const node of [...source.statements].reverse()) {
    if (!ts.isFunctionDeclaration(node) || !node.name || !targets.has(node.name.text) || !node.body) continue
    const start = node.body.getStart(source) + 1,
      end = node.body.end - 1
    result =
      result.slice(0, start) +
      `\n globalThis.__perfEnter('${node.name.text}'); try {\n` +
      result.slice(start, end) +
      '\n} finally { globalThis.__perfLeave() }\n' +
      result.slice(end)
  }
  if (id.endsWith('/space/liquid.ts')) {
    result = result
      .replace(
        '      fall(game,',
        '      globalThis.__perfCount("candidates", work?.active.length ?? s.liquids.size);\n      fall(game,',
      )
      .replace(
        '      relaxSurface(game,',
        '      globalThis.__perfCount("verticalSlept", typeof rest==="object"?rest?.floor.size??0:0);\n      relaxSurface(game,',
      )
      .replace(
        '      levelLiquids(game,',
        '      globalThis.__perfCount("gasSlept", typeof rest==="object"?rest?.gas.size??0:0);\n      levelLiquids(game,',
      )
      .replace(
        '  for (const id of ids) for (const d of DIRECTIONS) link(id, d)',
        '  globalThis.__perfCount("lateralVisits",ids.length);\n  for (const id of ids) for (const d of DIRECTIONS) link(id, d)',
      )
  }
  if (id.endsWith('/space/atmosphere.ts')) {
    result = result.replace(
      '  const baseCapacity = mixtureCapacity(atm.',
      '  globalThis.__perfCount("gasTransfers",links.length);\n  const baseCapacity = mixtureCapacity(atm.',
    )
  }
  if (id.endsWith('/src/world/space/sections.ts') && process.env.PERF_EDGE === '16')
    return result.replace('export const EDGE = 8', 'export const EDGE = 16')
  return result === code ? undefined : result
}

export async function engine(
  directory: string,
  output: string,
  tag: string,
  profile = false,
): Promise<typeof Scenarios> {
  const root = resolve(directory)
  const entry = resolve(import.meta.dirname, 'scenarios.ts')
  const bundle = await rolldown({
    input: entry,
    resolve: { alias: { '@': root + '/src' } },
    plugins: [
      {
        name: 'timing',
        resolveId(id, importer) {
          if (importer === entry && id.startsWith('../')) return resolve(root, 'scripts', id.slice(3) + '.ts')
          return null
        },
        transform(code, id) {
          if (profile) return insertTimers(code, id)
          if (id.endsWith('/src/world/space/sections.ts') && process.env.PERF_EDGE === '16')
            return code.replace('export const EDGE = 8', 'export const EDGE = 16')
          return undefined
        },
      },
    ],
  })
  const { output: chunks } = await bundle.generate({ format: 'esm', codeSplitting: false })
  await bundle.close()
  mkdirSync(output, { recursive: true })
  const path = resolve(output, `engine-${process.pid}-${tag}.mjs`)
  writeFileSync(path, chunks[0]!.code)
  return import(pathToFileURL(path).href)
}
