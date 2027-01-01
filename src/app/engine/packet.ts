import type { Parcel } from '@/core/types/game'
import type { Amounts } from '@/core/types/material'
import type { LiquidCell, LiquidCurrent, LiquidLayer } from '@/core/types/space'
import type { AirFlow } from '@/core/types/air'

// Short-lived wire format. IDs only address the accompanying string table.
// Each complete packet is transferred, applied once and returned for reuse.
// Double precision, property order, holes in face arrays and absent keys all
// matter here: the display replica is also the recovery checkpoint.
export interface Packet {
  data: Float64Array<ArrayBuffer>
  names: string[]
}
// The common metric surface reading has a fixed six-face vector. Its
// optional tail is present in construction order. Other layouts (including
// non-metric flows and additional instrument fields) keep the tagged path.
const faceKeys = ['dir', 'rate', 'faces', 'speeds', 'inlets', 'lips']
function compactFace(row: LiquidCurrent) {
  if (row.faces?.length !== 6 || !row.speeds) return 0
  let count = 0
  for (const k in row) if (faceKeys[count++] !== k) return 0
  if (count < 4 || (count >= 5 && row.inlets === undefined) || (count === 6 && !row.lips)) return 0
  return count
}

// Air readings start with the same seven signed quantities. Their
// directional pairs are appended in encounter order. Encode both
// orders as distinct layouts, falling back for extra or missing keys.
const gasKeys = ['incoming', 'outgoing', 'outsideIn', 'outsideOut', 'rise', 'dx', 'dy']
const inwardFirst = [...gasKeys, 'from', 'strongestIn', 'toward', 'strongestOut']
const outwardFirst = [...gasKeys, 'toward', 'strongestOut', 'from', 'strongestIn']
function compactAir(row: AirFlow) {
  let i = 0
  let keys = outwardFirst
  for (const key in row) {
    if (i === 7 && key === 'from') keys = inwardFirst
    if (key !== keys[i++]) return 0
  }
  if (i === 7) return 7
  if (i !== 9 && i !== 11) return 0
  const firstIn = keys === inwardFirst
  if ((firstIn || i === 11) && (typeof row.from !== 'number' || typeof row.strongestIn !== 'number')) return 0
  if ((!firstIn || i === 11) && (typeof row.toward !== 'number' || typeof row.strongestOut !== 'number'))
    return 0
  // 8 = out, 9 = in, 10 = out then in, 11 = in then out.
  return firstIn ? i : i - 1
}

export class Writer {
  private dict = new Map<string, number>()
  private names: string[] = []
  private data: Float64Array<ArrayBuffer>
  position = 0
  constructor(recycled?: ArrayBuffer) {
    this.data = new Float64Array(recycled?.byteLength ? recycled : new ArrayBuffer(8192))
  }
  word(n: number) {
    if (this.position >= this.data.length) {
      const grown = new Float64Array(this.data.length * 2)
      grown.set(this.data)
      this.data = grown
    }
    this.data[this.position++] = n
  }
  mark() {
    const pos = this.position
    this.word(0)
    return pos
  }
  set(pos: number, n: number) {
    this.data[pos] = n
  }
  key(key: string) {
    let id = this.dict.get(key)
    if (id === undefined) {
      id = this.names.length
      this.names.push(key)
      this.dict.set(key, id)
    }
    return id
  }
  finish(): Packet {
    return { data: this.data.subarray(0, this.position), names: this.names }
  }
  amounts(amounts: Amounts) {
    const first = this.mark()
    for (const key in amounts) {
      this.word(this.key(key))
      this.word(amounts[key]!)
    }
    this.set(first, (this.position - first - 1) / 2)
  }
  liquid(row: LiquidCell) {
    this.word(row.liters)
    this.word(row.layers.length)
    for (const l of row.layers) {
      this.word(this.key(l.group))
      this.word(l.temp)
      this.word(l.liters)
      this.word(l.density)
      this.word(l.viscosity)
      this.word(l.conductivity)
      this.word(l.capacity)
      this.amounts(l.fluids)
    }
  }
  // Fractions often have exactly the same component order in adjacent
  // parcels. A negative count reuses that prefix of the last transmitted
  // key list *in this packet*. Always send the original double values.
  private gasKeys: string[] = []
  private gasAmounts(amounts: Amounts) {
    const keys = this.gasKeys
    const first = this.mark()
    let i = 0
    for (const k in amounts) {
      if (k !== keys[i]) {
        // The order changed. Rewind just this row and send all key IDs.
        this.position = first
        keys.length = 0
        const pos = this.mark()
        for (const key in amounts) {
          keys.push(key)
          this.word(this.key(key))
          this.word(amounts[key]!)
        }
        this.set(pos, keys.length)
        return
      }
      this.word(amounts[k]!)
      i++
    }
    if (keys.length !== i) keys.length = i
    this.set(first, -i)
  }
  gas(p: Parcel) {
    if (p.amountSL === undefined) {
      this.word(-1)
      this.word(p.excess ?? 0)
      this.gasAmounts(p.fractions)
      return
    }
    this.word(p.amountSL)
    this.word(p.tempC!)
    this.gasAmounts(p.fractions)
  }
  // Current/air-flow readings have optional fields. Do not turn the lack
  // of a wet face into a reported speed of zero.
  private vector(values: number[]) {
    this.word(values.length)
    for (let i = 0; i < values.length; i++) this.word(values[i] ?? NaN)
  }
  reading(row: LiquidCurrent | AirFlow) {
    if ('dir' in row) {
      const fields = compactFace(row)
      if (fields) {
        this.word(-fields)
        this.word(row.dir)
        this.word(row.rate)
        for (let i = 0; i < 6; i++) this.word(row.faces![i] ?? NaN)
        this.vector(row.speeds!)
        if (fields >= 5) this.word(row.inlets!)
        if (fields === 6) this.vector(row.lips!)
        return
      }
    } else {
      const fields = compactAir(row)
      if (fields) {
        this.word(-fields)
        this.word(row.incoming)
        this.word(row.outgoing)
        this.word(row.outsideIn)
        this.word(row.outsideOut)
        this.word(row.rise)
        this.word(row.dx)
        this.word(row.dy)
        if (fields === 8 || fields === 10) {
          this.word(row.toward!)
          this.word(row.strongestOut!)
        }
        if (fields >= 9) {
          this.word(row.from!)
          this.word(row.strongestIn!)
        }
        if (fields === 11) {
          this.word(row.toward!)
          this.word(row.strongestOut!)
        }
        return
      }
    }
    const pos = this.mark()
    let count = 0
    for (const k in row) {
      const value = row[k as keyof typeof row] as number | number[] | string | undefined
      const key = this.key(k) * 4
      count++
      if (typeof value === 'number') {
        this.word(key)
        this.word(value)
      } else if (typeof value === 'string') {
        this.word(key + 1)
        this.word(this.key(value))
      } else if (value) {
        this.word(key + 2)
        this.vector(value)
      } else this.word(key + 3)
    }
    this.set(pos, count)
  }
  numbers(table?: Map<number, number>) {
    this.word(table?.size ?? 0)
    if (table)
      for (const key of table.keys()) {
        this.word(key)
        this.word(table.get(key)!)
      }
  }
}

export class Reader {
  private at = 0
  private data: Float64Array
  private names: string[]
  constructor({ data, names }: Packet) {
    this.data = data
    this.names = names
  }
  word() {
    return this.data[this.at++]!
  }
  finish() {
    if (this.at !== this.data.length) throw Error('incomplete projection')
  }
  amounts() {
    const obj: Amounts = {}
    for (let i = this.word(); i > 0; i--) obj[this.names[this.word()]!] = this.word()
    return obj
  }
  liquid(): LiquidCell {
    const liters = this.word()
    const size = this.word()
    const layers = new Array<LiquidLayer>(size)
    for (let i = 0; i < size; i++) {
      const group = this.names[this.word()]!,
        temp = this.word(),
        l = this.word(),
        density = this.word(),
        viscosity = this.word(),
        conductivity = this.word(),
        capacity = this.word()
      layers[i] = {
        group,
        fluids: this.amounts(),
        temp,
        liters: l,
        density,
        viscosity,
        conductivity,
        capacity,
      }
    }
    return { liters, layers }
  }
  private gasKeys: string[] = []
  private gasAmounts() {
    const keys = this.gasKeys
    const count = this.word()
    const values: Amounts = {}
    if (count < 0) {
      if (-count > keys.length) throw Error('unknown gas keys')
      if (keys.length !== -count) keys.length = -count
      for (let i = 0; i < -count; i++) values[keys[i]!] = this.word()
    } else {
      keys.length = count
      for (let i = 0; i < count; i++) {
        const key = this.names[this.word()]!
        keys[i] = key
        values[key] = this.word()
      }
    }
    return values
  }
  gas(): Parcel {
    const amountSL = this.word(),
      tempC = this.word()
    return amountSL < 0
      ? { fractions: this.gasAmounts(), excess: tempC }
      : { amountSL, fractions: this.gasAmounts(), tempC }
  }
  private vector(length = this.word()) {
    const array = new Array<number>(length)
    for (let i = 0; i < length; i++) {
      const n = this.word()
      if (!Number.isNaN(n)) array[i] = n
    }
    return array
  }
  reading<T extends LiquidCurrent | AirFlow>(): T {
    const fields = this.word()
    if (fields <= -7 && fields >= -11) {
      const gas: AirFlow = {
        incoming: this.word(),
        outgoing: this.word(),
        outsideIn: this.word(),
        outsideOut: this.word(),
        rise: this.word(),
        dx: this.word(),
        dy: this.word(),
      }
      if (fields === -8 || fields === -10) {
        gas.toward = this.word()
        gas.strongestOut = this.word()
      }
      if (fields <= -9) {
        gas.from = this.word()
        gas.strongestIn = this.word()
      }
      if (fields === -11) {
        gas.toward = this.word()
        gas.strongestOut = this.word()
      }
      return gas as T
    }
    if (fields < 0) {
      if (fields < -6 || fields > -4) throw Error('unknown face layout')
      const current: LiquidCurrent = {
        dir: this.word() as LiquidCurrent['dir'],
        rate: this.word(),
        faces: this.vector(6),
        speeds: this.vector(),
      }
      if (fields <= -5) current.inlets = this.word()
      if (fields === -6) current.lips = this.vector()
      return current as T
    }
    const obj: Record<string, unknown> = {}
    for (let i = fields; i > 0; i--) {
      const tag = this.word(),
        key = this.names[tag >> 2]!
      switch (tag & 3) {
        case 0:
          obj[key] = this.word()
          break
        case 1:
          obj[key] = this.names[this.word()]
          break
        case 2:
          obj[key] = this.vector()
          break
        case 3:
          obj[key] = undefined
          break
      }
    }
    return obj as T
  }
  numbers(table: Map<number, number>) {
    table.clear()
    for (let i = this.word(); i > 0; i--) table.set(this.word(), this.word())
  }
  update<T>(table: Map<number, T>, read: () => T) {
    const prefix = this.word(),
      count = this.word()
    if (prefix === 0) table.clear()
    else if (prefix > 0 && prefix < table.size) {
      let index = 0
      for (const key of table.keys()) if (index++ >= prefix) table.delete(key)
    }
    for (let i = 0; i < count; i++) table.set(this.word(), read())
  }
}

// Parcels are immutable between replacement operations except for the
// exposed temperatures. Keep a prefix of the actual iteration order. If
// keys are removed/reinserted, rebuild the suffix in the new order.
export class Rows<T extends object> {
  private keys: number[] = []
  private objects: T[] = []
  private temp: number[] = []
  private readonly stamp?: (item: T) => number
  constructor(stamp?: (item: T) => number) {
    this.stamp = stamp
  }
  write(table: Map<number, T>, writer: Writer, encode: (item: T) => void) {
    const order = writer.mark(),
      length = writer.mark()
    let prefix = -1,
      count = 0,
      i = 0
    for (const key of table.keys()) {
      const item = table.get(key)!
      const t = this.stamp ? this.stamp(item) : 0
      if (prefix === -1 && this.keys[i] !== key) prefix = i
      if (prefix !== -1 || this.objects[i] !== item || Number.isNaN(t) || !Object.is(t, this.temp[i])) {
        writer.word(key)
        encode(item)
        this.keys[i] = key
        this.objects[i] = item
        this.temp[i] = t
        count++
      }
      i++
    }
    if (prefix === -1 && i < this.keys.length) prefix = i
    this.keys.length = this.objects.length = this.temp.length = i
    writer.set(order, prefix)
    writer.set(length, count)
  }
}
