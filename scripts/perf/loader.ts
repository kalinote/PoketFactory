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
  'exchangeSolids',
  'dissolveSolids',
  'disperse',
  'stepParticles',
  'sampleReactions',
  'stepMediaReactions',
  'tickStageSteadyGoals',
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
  // Activity counters only exist in the profiling bundle. Avoid per-face
  // timer calls in the uninstrumented acceptance and allocation runs.
  function before(line: string, instrument: string) {
    result = result.replace(line, instrument + '\n' + line)
  }
  if (id.endsWith('/space/atmosphere.ts')) {
    before(
      '  const baseCapacity = mixtureCapacity(atm.',
      'globalThis.__perfCount("gasTransfers",links.length);globalThis.__perfCount("airCells",nodes.size);',
    )
    before('    graph = blankGraph(s)', 'globalThis.__perfCount("airTopologyRefresh",1);')
    before('    if (!edges) {', 'globalThis.__perfCount(edges?"neighborHit":"neighborBuild",1);')
    // Count the decision itself, including the unobstructed-face fast
    // path. Counting only calls to gasPassage omits the common case.
    before('      const open =', 'globalThis.__perfCount("airCandidates",1);')
  }
  if (id.endsWith('/space/liquid.ts')) {
    before(
      '  function link(id: number, d: Face) {',
      'globalThis.__perfCount("laterallyAsleep",typeof rest==="object"?rest.still.size:0);',
    )
    before('    const moved =\n      f.to < 0', 'globalThis.__perfCount("liquidAccepted",1);')
    before('    if (done.has(key)) return', 'globalThis.__perfCount("liquidProposals",1);')
  }
  if (id.endsWith('/space/regions.ts')) {
    before('    r = partition(s)', 'globalThis.__perfCount("topologyRefresh",1);')
    before('  return r\n}\n\n// Use exactly', 'globalThis.__perfCount("regionQueries",1);')
    before('  const next = gasPlan(', 'globalThis.__perfCount("pressureRefresh",1);')
    before(
      '  if (i === cells.size) return prev.edges',
      'if(i===cells.size) globalThis.__perfCount("pressureReuse",1);',
    )
    before(
      '          if (room.mixes && a.edges.length)',
      'if(room.mixes) globalThis.__perfCount("traceMixing",1);',
    )
  }
  if (id.endsWith('/space/channel.ts')) {
    before('    const edge = Math.max(a.bed, b.bed)', 'globalThis.__perfCount("columnProposals",1);')
    before('    next.set(key, (sign * n)', 'globalThis.__perfCount("columnAccepted",1);')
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
  const offset = Number(process.env.PERF_OFFSET ?? 0)
  if (!Number.isSafeInteger(offset) || Math.abs(offset) > 5) throw Error('invalid fixture translation')
  const bundle = await rolldown({
    input: entry,
    // Do not let the host tsconfig resolve @/ paths into the working tree
    // when benchmarking an independent checkout.
    tsconfig: false,
    resolve: { alias: { '@': root + '/src' } },
    plugins: [
      {
        name: 'timing',
        resolveId(id, importer) {
          if (importer?.startsWith(import.meta.dirname + '/') && id.startsWith('../'))
            return resolve(root, 'scripts', id.slice(3) + '.ts')
          return null
        },
        transform(code, id) {
          if (id.includes('/src/') && !id.startsWith(root + '/src/') && !id.includes('/node_modules/'))
            throw Error('mixed engine roots: ' + id + ' in ' + root)

          // Translate the common test origin only, never the game's
          // coordinate system. Both builds receive identical edits.
          if (offset && id.endsWith('/scripts/z-labs.ts')) {
            if (!code.includes('14 + x')) throw Error('unknown lab origin')
            return code.replaceAll('14 + x', String(14 + offset) + ' + x')
          }
          if (process.env.PERF_REACTIONS === '1' && id.endsWith('/space/chemistry.ts')) {
            // Reuse the same source expression for the reference enthalpy
            // change of each unmetered batch. Signed reaction heat stays
            // separate. Products and the UI meter are never modified.
            const marker = '    row.rate = extent / dt'
            const begin = code.indexOf('      const solidH = ')
            const end = code.indexOf('      count(s.chemistry.reference, key,')
            if (!code.includes(marker) || begin < 0 || end <= begin) throw Error('unknown chemistry meter')
            const probe =
              marker +
              '\n    {\n' +
              code.slice(begin, end) +
              '      globalThis.__perfReact.record("' +
              tag +
              '",{cell:id,rule:r.id,extent,nu:p.nu,heat:row.heat,reference:batches*scale*reference},measuredSpecies)\n    }'
            return (
              "import { SUBSTANCES as measuredSpecies } from '@/data/species'\n" + code.replace(marker, probe)
            )
          }
          if (process.env.PERF_WAKE === '1' && id.endsWith('/space/liquid.ts')) {
            const marker = '  for (const id of ids) for (const d of DIRECTIONS) link(id, d)'
            // Count only cells actually handed to the three traversals.
            // The input pass, authoritative state and per-step comparisons
            // remain untouched. Reject stale instrumentation points.
            const flow = '  distribute(g, requests, dt)'
            let calls = 0
            if (
              !code.includes(marker) ||
              code.split(flow).length !== 3 ||
              !code.includes('    done.add(key)')
            )
              throw Error('unknown liquid schedule')
            const measured = code
              .replace(/detailedCells\(s[^)]*\)/g, (call) => {
                const pass = ['floor', 'gas', 'still'][calls++]
                return 'globalThis.__perfWake.visit("' + tag + '","' + pass + '",' + call + ')'
              })
              .replaceAll(flow, '  globalThis.__perfWake.propose("' + tag + '",requests)\n' + flow)
            if (calls !== 3) throw Error('unknown liquid visits')
            if (tag === 'a') return measured
            const instrumented = measured.replace(
              '    done.add(key)',
              '    globalThis.__perfWake.face(key)\n    done.add(key)',
            )
            return (
              "import { section as measuredSection } from '@/world/space/sections'\n" +
              instrumented.replace(
                marker,
                '  globalThis.__perfWake.record(s,typeof rest==="object"?rest:undefined,ids)\n' +
                  '  globalThis.__perfWake.repeated(s,ids,id=>{const {x,y,z}=siteOf(id);return measuredSection(x,y,z)})\n' +
                  marker,
              )
            )
          }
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
