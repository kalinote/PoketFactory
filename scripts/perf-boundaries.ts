// Audit the prescribed disturbances separately from the timed solver and
// the lossless comparison. Input files are trusted local test recordings.
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { deserialize } from 'node:v8'
import { engine } from './perf/loader.ts'
import { identical, state } from './perf/compare.ts'
import type { Command } from './perf/scenarios'
import type { GameState } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'

const paths = process.argv.slice(2)
const ref = process.env.PERF_REF
if (!ref || !paths.length)
  throw Error('PERF_REF=<baseline> node scripts/perf-boundaries.ts <compare-directory> ...')
const out = process.env.PERF_OUT ?? mkdtempSync(join(tmpdir(), 'pf-boundaries-'))
mkdirSync(out, { recursive: true })
const a = await engine(ref, out, 'a')
const b = await engine(process.env.PERF_ROOT ?? '.', out, 'b')
const cold = Number(process.env.PERF_COLD ?? 0)
type Row = { step: number; residual: { moles: Amounts; heat: number } }
function replay(api: typeof a, path: string, end: number) {
  const {
    initial: g,
    commands,
    seed,
  } = deserialize(readFileSync(path)) as { initial: GameState; commands: Command[]; seed: number }
  g.random = api.mulberry32(seed)
  g.emit = () => {}
  g.storage = null
  const entries = []
  let step = 0
  for (const cmd of commands) {
    if (cmd.step > end) break
    if (step >= cmd.step) throw Error('out-of-order command')
    while (step + 1 < cmd.step) {
      step++
      if (api === b && cold && step % cold === 0) Object.assign(g, structuredClone(state(g)))
      api.step(g, 1 / 30)
    }
    const input = api.auditCommand(g, cmd.action)
    entries.push({ ...cmd, ...input })
  }
  return entries
}
for (const dir of paths) {
  const target = join(out, basename(dir))
  mkdirSync(target, { recursive: true })
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.trace.json'))) {
    const scene = f.slice(0, -'.trace.json'.length)
    const rows = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Row[]
    const path = join(dir, scene + '.input')
    const end = rows.at(-1)?.step ?? 0
    const entries = replay(a, path, end),
      check = replay(b, path, end)
    if (entries.length !== check.length) throw Error('command count')
    entries.forEach((entry, i) => identical(entry, check[i], entry.step, scene + ' / external command'))
    if (!entries.length) continue
    const results = rows.map(({ step, residual }) => {
      const moles = { ...residual.moles }
      let heat = residual.heat
      for (const entry of entries) {
        if (entry.step > step) break
        for (const [key, value] of Object.entries(entry.moles)) moles[key] = (moles[key] ?? 0) - value
        heat -= entry.heat
      }
      return { step, raw: residual, afterCommands: { moles, heat } }
    })
    writeFileSync(join(target, scene + '.budget.json'), JSON.stringify({ entries, results }))
    console.log(
      JSON.stringify({
        dir,
        scene,
        commands: entries.length,
        steps: end,
        exact: true,
        maxMoles: Math.max(
          ...results.map((r) => Math.max(0, ...Object.values(r.afterCommands.moles).map(Math.abs))),
        ),
        maxHeat: Math.max(...results.map((r) => Math.abs(r.afterCommands.heat))),
      }),
    )
  }
}
