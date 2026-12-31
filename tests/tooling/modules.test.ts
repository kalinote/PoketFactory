import { globSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

// 保留原构建对遗漏文件的检查。类型引用参与可达性检查，但不会创建运行时依赖。
const sources = globSync('src/**/*.ts').map((file) => file.replaceAll('\\', '/'))
const dependencies = new Map<string, Set<string>>()
const imports = new Map<string, Set<string>>()
for (const file of sources) {
  const code = readFileSync(file, 'utf8')
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.ESNext)
  const all = new Set<string>()
  const runtime = new Set<string>()
  dependencies.set(file, all)
  imports.set(file, runtime)

  function resolve(specifier: string) {
    const base = specifier.startsWith('@/') ? 'src' : posix.dirname(file)
    const path = posix.join(base, specifier.replace(/^@\//, '')).replace(/\.ts$/, '')
    return path + '.ts'
  }

  for (const item of source.statements) {
    if (!ts.isImportDeclaration(item) && !ts.isExportDeclaration(item)) continue
    const spec = item.moduleSpecifier
    if (!spec || !ts.isStringLiteral(spec) || !/^(@\/|\.)/.test(spec.text) || spec.text.endsWith('.css'))
      continue
    // Vite embeds the playable saves in both builds as text.
    if (spec.text.endsWith('.txt?raw')) {
      const asset = posix.join(posix.dirname(file), spec.text.slice(0, -4))
      if (!readFileSync(asset, 'utf8').startsWith('PF')) throw Error('无效的实验存档 ' + asset)
      continue
    }
    // The inline worker is a second entry point in both Vite builds.
    const target = resolve(spec.text.replace(/\?worker&inline$/, ''))
    all.add(target)
    const clause = ts.isImportDeclaration(item) ? item.importClause : item
    if (clause?.isTypeOnly) continue
    const bindings = ts.isImportDeclaration(item) ? item.importClause?.namedBindings : item.exportClause
    if (
      bindings &&
      (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
      bindings.elements.length &&
      bindings.elements.every((el) => el.isTypeOnly) &&
      !(ts.isImportDeclaration(item) && item.importClause?.name)
    )
      continue
    runtime.add(target)
  }
}

test('游戏入口覆盖全部源码，静态运行时依赖没有环', () => {
  const visited = new Set<string>()
  function visit(file: string) {
    if (visited.has(file)) return
    visited.add(file)
    for (const dep of dependencies.get(file) ?? []) visit(dep)
  }
  visit('src/main.ts')
  expect([...visited].sort()).toEqual([...sources].sort())

  const complete = new Set<string>()
  function checkCycle(file: string, stack: string[]) {
    if (complete.has(file)) return
    if (stack.includes(file)) throw new Error([...stack.slice(stack.indexOf(file)), file].join(' → '))
    for (const dep of imports.get(file) ?? []) checkCycle(dep, [...stack, file])
    complete.add(file)
  }
  for (const file of sources) checkCycle(file, [])
})

test('模拟与进度不依赖存档和浏览器界面，存档不依赖界面', () => {
  const engine = /^src\/(core|data|buildings|simulation|progression|world)\//
  const storage = /^src\/persistence\//
  for (const [file, deps] of dependencies) {
    if (!engine.test(file) && !storage.test(file)) continue
    for (const dep of deps) {
      expect(engine.test(dep) || (storage.test(file) && storage.test(dep)), file + ' → ' + dep).toBe(true)
    }
  }
})
