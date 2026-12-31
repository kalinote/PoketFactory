// Test fixtures only. JSON alone loses maps, aliases, sparse arrays,
// explicitly absent values and signed zero. No playable files use this.
type Value = number | string | boolean | null | [number]
type Row = [string, Value[]]
export interface Portable {
  root: Value
  rows: Row[]
}
export function encode(value: unknown): Portable {
  const ids = new Map<object, number>()
  const rows: Row[] = []
  function write(item: unknown): Value {
    if (item === undefined) return [-1]
    if (item === null || typeof item === 'boolean' || typeof item === 'string') return item
    if (typeof item === 'number') {
      if (Object.is(item, -0)) return [-2]
      if (item === Infinity) return [-3]
      if (!Number.isFinite(item)) throw Error('invalid benchmark number')
      return item
    }
    if (typeof item !== 'object') throw Error('unexpected fixture value')
    const existing = ids.get(item)
    if (existing !== undefined) return [existing]
    const at = rows.length
    ids.set(item, at)
    const fields: Value[] = []
    if (item instanceof Set) {
      rows.push(['set', fields])
      for (const entry of item) fields.push(write(entry))
    } else if (item instanceof Map) {
      rows.push(['map', fields])
      for (const [key, entry] of item) fields.push(write(key), write(entry))
    } else {
      if (!Array.isArray(item) && item.constructor !== Object) throw Error('unexpected fixture class')
      rows.push([Array.isArray(item) ? String(item.length) : 'obj', fields])
      for (const [key, entry] of Object.entries(item)) fields.push(key, write(entry))
    }
    return [at]
  }
  return { root: write(value), rows }
}
export function decode({ root, rows }: Portable): unknown {
  const objects: unknown[] = rows.map(([type]) =>
    type === 'set' ? new Set() : type === 'map' ? new Map() : type === 'obj' ? {} : new Array(Number(type)),
  )
  const read = (value: Value) =>
    !Array.isArray(value)
      ? value
      : value[0] === -1
        ? undefined
        : value[0] === -2
          ? -0
          : value[0] === -3
            ? Infinity
            : objects[value[0]]
  for (let i = 0; i < rows.length; i++) {
    const target = objects[i]
    const [, fields] = rows[i]!
    if (target instanceof Set) {
      for (const field of fields) target.add(read(field))
    } else
      for (let j = 0; j < fields.length; j += 2) {
        const key = read(fields[j]!),
          v = read(fields[j + 1]!)
        if (target instanceof Map) target.set(key, v)
        else
          Object.defineProperty(target, key as string, {
            configurable: true,
            enumerable: true,
            writable: true,
            value: v,
          })
      }
  }
  return read(root)
}
