/**
 * 可选的历史校验。只在独立进程中运行固定的首版代码，绝不覆盖已提交的样本。
 * 正常开发、构建、Vitest 和 CI 都无需 Git 历史或旧版脚本。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { strictEqual } from 'node:assert'
import * as v from 'valibot'

const revision = '06db653e3cf154644f8af14c246054021563f8cf'

function source(path: string) {
  return execFileSync('git', ['show', revision + ':' + path], { encoding: 'utf8' })
}

const manifest = v.parse(v.object({ js: v.array(v.string()) }), JSON.parse(source('manifest.json')))
const bundle = manifest.js.map(source).join('\n\n')
const legacy = source('tests/regression.mjs')
// 复用当时的浏览器桩和测试入口，额外读取旧引擎中的地形、电力和任务进度。
const header = legacy.slice(0, legacy.indexOf('const scriptPath ='))
const harness = legacy
  .slice(legacy.indexOf('function makeEl('), legacy.indexOf('assert.strictEqual(T.GAME_VERSION'))
  .replace(
    'GAME_VERSION, SAVE_KEY,',
    [
      'setupStarterFactory, mulberry32,',
      'terrain: () => ({ores: ORE_MAP, obstacles: OBSTACLE_MAP}),',
      'progress: () => ({coins, counts: deliveredCounts, stage: stageProg,',
      'supply: powerState.totalSupply, demand: powerState.totalDemand}),',
      'GAME_VERSION, SAVE_KEY,',
    ].join(' '),
  )

const scenario = new URL('../tests/regression/production-lines.ts', import.meta.url)
const output = execFileSync(process.execPath, ['--input-type=module', '-'], {
  encoding: 'utf8',
  input: `
    ${header}
    const script = ${JSON.stringify(bundle)}
    ${harness}
    import { runProductionLines } from ${JSON.stringify(scenario.href)}
    const snapshots = {}
    for (const count of [21, 22, 24]) {
      T.setupStarterFactory('铁'.repeat(count))
      snapshots['seed-' + count + '.txt'] = await T.encodeSaveString()
    }
    Math.random = T.mulberry32(462)
    T.setupStarterFactory('F-2026')
    T.saveGame()
    snapshots['factory.json'] = store[T.SAVE_KEY]
    snapshots['factory.txt'] = await T.encodeSaveString()
    const frames = runProductionLines({ ...T, ...T.terrain(), grid: grid(), step: T.stepSimulation })
    snapshots['production.json'] = JSON.stringify(frames, null, 2)
    process.stdout.write(JSON.stringify(snapshots))
  `,
})

const snapshots = v.parse(v.record(v.string(), v.string()), JSON.parse(output))
const files = ['seed-21.txt', 'seed-22.txt', 'seed-24.txt', 'factory.json', 'factory.txt', 'production.json']
for (const file of files) {
  const fixture = new URL('../tests/fixtures/v1/' + file, import.meta.url)
  strictEqual(snapshots[file] + '\n', readFileSync(fixture, 'utf8'), file)
  console.log('✓', file)
}
