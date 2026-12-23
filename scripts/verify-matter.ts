// node scripts/verify-matter.ts
// Freeze the working tree in a private build directory. Every experiment
// starts from that tree, never modifying the developer's copy or node_modules.
import { strict as assert } from 'node:assert'
import { spawnSync, execFileSync } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { SubstanceDefinition } from '@/data/species'

const artifacts = mkdtempSync(join(process.env.MAT_OUTPUT ?? tmpdir(), 'matter-'))
console.log('MAT evidence', artifacts)
const root = join(artifacts, 'build')
mkdirSync(root)
const inputs = [
  'src',
  'tests',
  'scripts',
  'docs/examples',
  'index.html',
  'package.json',
  'package-lock.json',
  ...readdirSync('.').filter((k) => k.endsWith('.config.ts') || k.startsWith('tsconfig')),
]
for (const path of inputs) cpSync(path, join(root, path), { recursive: true })
const file = 'src/data/species.ts'
const source = readFileSync(join(root, file), 'utf8')
const frozen = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((d) => d.isFile())
  .map((d) => join(d.parentPath, d.name))
  .filter((path) => path !== join(root, file))
  .sort()
const fingerprint = () => {
  const h = createHash('sha256')
  for (const path of frozen) h.update(path.slice(root.length)).update(readFileSync(path))
  return h.digest('hex')
}
const original = fingerprint()
// Node's recursive readdir also follows directory symlinks. Vite caches do not belong to the frozen sources.
symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'dir')
const base = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const key = 'm' + randomUUID().replaceAll('-', '').slice(0, 12)
const newName = '试验液' + key.slice(-4)
const trial = { id: key, liquid: key + '_l', gas: key + '_g', name: newName }
const report: Record<string, unknown> = {
  base,
  frozenFiles: frozen.length,
  original,
  catalog: createHash('sha256').update(source).digest('hex'),
  key,
}
const start = source.indexOf('const substancesDefinitions = {') + 'const substancesDefinitions = {'.length
const end = source.indexOf('} as const satisfies Record<string, RecordInput>')
assert(start > 30 && end > start)
interface Metrics {
  record: SubstanceDefinition
  head: number
  delivered: number
  vaporL: number
  spatialVaporL: number
  layers: number
  frozen: number
  firstFraction: number
}
type Change = Partial<SubstanceDefinition>
function catalog(id: string, record: object | undefined, position = end) {
  const addition = record ? '\n  ' + id + ': ' + JSON.stringify(record, null, 2) + ',\n' : ''
  return { code: source.slice(0, position) + addition + source.slice(position), addition }
}
function run(
  name: string,
  record?: Change,
  options: { id?: string; position?: number; load?: boolean; missing?: boolean; build?: boolean } = {},
) {
  const id = options.id ?? trial.id
  const spec = record
    ? { id, liquid: record.liquid!.key, gas: record.gas?.key, name: record.name }
    : { id: 'ch3oh', liquid: 'ch3oh', gas: 'ch3oh_vapor', name: '甲醇' }
  const path = join(artifacts, name)
  const { code, addition } = catalog(id, record, options.position)
  writeFileSync(join(root, file), code)
  writeFileSync(path + '.addition.txt', addition)
  const env = {
    ...process.env,
    MAT_TRIAL: JSON.stringify(spec),
    MAT_REPORT: path + '.json',
    MAT_LOAD: options.load ? join(artifacts, 'D1.json.pf') : '',
    MAT_MISSING: options.missing ? '1' : '',
  }
  function command(tool: string, args: string[]) {
    const result = spawnSync(tool, args, { cwd: root, encoding: 'utf-8', env, maxBuffer: 16 * 1024 * 1024 })
    const logging = result.stdout + '\n' + result.stderr
    writeFileSync(path + '.log', '\n$ ' + tool + ' ' + args.join(' ') + '\n' + logging, { flag: 'a' })
    if (result.status !== 0) throw Error(name + ' ' + tool + ' ' + logging.slice(-2400))
  }
  command('npm', ['test', '--', 'tests/integration/mat-registration.test.ts'])
  if (options.build) {
    command('npm', ['run', 'typecheck'])
    command('npm', [
      'test',
      '--',
      'tests/integration/save-code.test.ts',
      'tests/integration/mat-examples.test.ts',
    ])
    command('npx', ['--no-install', 'vite', 'build'])
    command('npx', ['--no-install', 'vite', 'build', '--mode', 'single'])
    command('npx', ['--no-install', 'playwright', 'test', 'tests/e2e/z-world.spec.ts', '-g', 'MAT-7'])
  }
  assert.equal(fingerprint(), original)
  assert.equal(readFileSync(join(root, file), 'utf8'), code)
  const metrics = JSON.parse(readFileSync(path + '.json', 'utf8')) as Metrics
  const row = { ...metrics, record: undefined }
  report[name] = row
  console.log(name, JSON.stringify(row))
  writeFileSync(join(artifacts, 'report.json'), JSON.stringify(report, null, 2))
  return metrics
}
const reference = run('reference', undefined, { build: true })
assert(reference.firstFraction > 0.3)
const record: SubstanceDefinition = {
  ...reference.record,
  name: newName,
  formula: 'X',
  liquid: { key: trial.liquid, defaultTemp: 25, name: newName },
  gas: { key: trial.gas, defaultTemp: 84.7 },
  color: { solid: '#ebdaff', liquid: '#b074ff', gas: '#f8b8da' },
  stroke: '#7018ae',
}
const close = (a: number, b: number) =>
  assert(Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(b)), String(a) + ' ≠ ' + String(b))
const same = (a: Metrics) => {
  for (const k of [
    'head',
    'delivered',
    'vaporL',
    'spatialVaporL',
    'layers',
    'frozen',
    'firstFraction',
  ] as const)
    close(a[k], reference[k])
}
same(run('D1', record, { build: true }))
same(run('D2-order', record, { position: start, load: true }))
same(
  run(
    'D2-key',
    {
      ...record,
      liquid: { ...record.liquid!, key: 'z' + key + '_l' },
      gas: { ...record.gas!, key: 'z' + key + '_g' },
    },
    { id: 'z' + key, load: true, missing: true },
  ),
)
const heavy = run('D3-density', {
  ...record,
  density: { ...record.density, liquid: 2 * record.density.liquid },
})
close(heavy.head, 2 * reference.head)
assert(run('D3-viscosity', { ...record, viscosity: record.viscosity! * 10 }).delivered < reference.delivered)
const latent = run('D3-latent', { ...record, dHvap: record.dHvap * 2 })
close(latent.vaporL * 2, reference.vaporL)
assert(latent.spatialVaporL < reference.spatialVaporL)
assert.equal(reference.layers, 1)
assert.equal(run('D4', { ...record, miscible: key }).layers, 2)
const condensed = {
  ...record,
  gas: undefined,
  dHvap: undefined,
  gamma: undefined,
  gasConductivity: undefined,
  boilK: undefined,
  cp: { solid: record.cp.solid, liquid: record.cp.liquid },
  color: { solid: record.color.solid, liquid: record.color.liquid },
}
const noGas = run('D5', condensed as Change)
assert.equal(noGas.vaporL, 0)
assert(noGas.frozen > 0)
const checkTypes = () => {
  const r = spawnSync('npx', ['--no-install', 'tsc', '--noEmit', '-p', 'tsconfig.app.json'], {
    cwd: root,
    encoding: 'utf-8',
  })
  return { ok: r.status === 0, text: r.stdout + r.stderr }
}
const valid = checkTypes()
writeFileSync(join(artifacts, 'D5-typed.log'), valid.text)
assert(valid.ok, valid.text)
writeFileSync(join(root, file), catalog('ch3oh', record).code)
const duplicate = checkTypes()
writeFileSync(join(artifacts, 'D5-duplicate.log'), duplicate.text)
assert(!duplicate.ok && duplicate.text.includes('TS1117'), '重复物质 ID 必须使构建失败')
report['D5-duplicate'] = 'TS1117'
const gasOnly = {
  name: newName,
  formula: 'X',
  gas: record.gas,
  gasConductivity: 0.018,
  cp: { gas: 27 },
  molarMass: 40,
  gamma: 1.3,
  color: { gas: '#deeffa' },
  stroke: '#6385a1',
}
// Exercise optional capabilities independently of the three-phase template.
function extension(name: string, item: object) {
  const { code, addition } = catalog(key, item)
  const path = join(artifacts, name)
  writeFileSync(join(root, file), code)
  writeFileSync(path + '.addition.txt', addition)
  const result = checkTypes()
  writeFileSync(path + '.log', result.text)
  assert(result.ok, result.text)
  const runtime = spawnSync('npm', ['test', '--', 'tests/integration/mat-extensions.test.ts'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, MAT_EXTENSION: key },
  })
  const log = runtime.stdout + runtime.stderr
  writeFileSync(path + '.log', log, { flag: 'a' })
  assert.equal(runtime.status, 0, log.slice(-1500))
  assert.equal(fingerprint(), original)
  assert.equal(readFileSync(join(root, file), 'utf8'), code)
  report[name] = 'PASS'
  console.log(name, 'PASS')
}
extension('D5-gas', gasOnly)
const solution = {
  key: key + '_aq',
  name: newName + '溶液',
  solvent: 'water',
  formula: 'X(aq)',
  color: '#96f',
  darkColor: '#528',
}
extension('D4-absorption', {
  ...gasOnly,
  dissolved: {
    ...solution,
    density: 1.0065,
    absorption: { gas: trial.gas, slPerL: 4, affinity: 0.65, tempScale: 30, rate: 0.2, heat: 6 },
  },
})
extension('D4-precipitation', {
  name: newName,
  formula: 'X',
  molarMass: 100,
  solidProps: { conductivity: 0.014, strength: 12 },
  stroke: '#608',
  density: { solid: 2.5 },
  cp: { solid: 70 },
  color: { solid: '#bf9' },
  dissolved: {
    ...solution,
    density: 1.15,
    precipitation: {
      solventL: 0.9,
      molarMass: 100,
      heat: 15,
      solubility: [
        [0, 0.2],
        [100, 0.2],
      ],
    },
  },
})
writeFileSync(join(root, file), source)
run('D5-missing', undefined, { load: true, missing: true })
assert.equal(fingerprint(), original)
console.log('MAT D1–D5 PASS', artifacts)
