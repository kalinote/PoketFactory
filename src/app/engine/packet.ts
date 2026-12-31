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
  gas(p: Parcel) {
    if (p.amountSL === undefined) {
      this.word(-1)
      this.word(p.excess ?? 0)
      this.amounts(p.fractions)
      return
    }
    this.word(p.amountSL)
    this.word(p.tempC!)
    this.amounts(p.fractions)
  }
  // Current/air-flow readings have optional fields. Do not turn the lack
  // of a wet face into a reported speed of zero.
  reading(row: LiquidCurrent | AirFlow) {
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
        this.word(value.length)
        for (let i = 0; i < value.length; i++) this.word(value[i] ?? NaN)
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
    const layers: LiquidLayer[] = []
    for (let i = this.word(); i > 0; i--) {
      const group = this.names[this.word()]!,
        temp = this.word(),
        l = this.word(),
        density = this.word(),
        viscosity = this.word(),
        conductivity = this.word(),
        capacity = this.word()
      layers.push({
        group,
        fluids: this.amounts(),
        temp,
        liters: l,
        density,
        viscosity,
        conductivity,
        capacity,
      })
    }
    return { liters, layers }
  }
  gas(): Parcel {
    const amountSL = this.word(),
      tempC = this.word()
    return amountSL < 0
      ? { fractions: this.amounts(), excess: tempC }
      : { amountSL, fractions: this.amounts(), tempC }
  }
  reading<T extends LiquidCurrent | AirFlow>(): T {
    const obj: Record<string, unknown> = {}
    for (let i = this.word(); i > 0; i--) {
      const tag = this.word(),
        key = this.names[tag >> 2]!
      switch (tag & 3) {
        case 0:
          obj[key] = this.word()
          break
        case 1:
          obj[key] = this.names[this.word()]
          break
        case 2: {
          const array = new Array<number>(this.word())
          for (let j = 0; j < array.length; j++) {
            const n = this.word()
            if (!Number.isNaN(n)) array[j] = n
          }
          obj[key] = array
          break
        }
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
