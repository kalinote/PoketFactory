export class BitWriter {
  constructor() {
    this.bytes = []
    this.cur = 0
    this.bits = 0
  }
  write(val, n) {
    for (let i = n - 1; i >= 0; i--) {
      this.cur = (this.cur << 1) | ((val >>> i) & 1)
      this.bits++
      if (this.bits === 8) {
        this.bytes.push(this.cur)
        this.cur = 0
        this.bits = 0
      }
    }
  }
  writeVarUint(v) {
    v = Math.max(0, Math.floor(v))
    while (v >= 0x80) {
      this.write((v & 0x7f) | 0x80, 8)
      v = Math.floor(v / 128)
    }
    this.write(v & 0x7f, 8)
  }
  finish() {
    if (this.bits > 0) this.bytes.push(this.cur << (8 - this.bits))
    return new Uint8Array(this.bytes)
  }
}

export class BitReader {
  constructor(u8) {
    this.u8 = u8
    this.pos = 0
    this.bitPos = 0
  }
  read(n) {
    let val = 0
    for (let i = 0; i < n; i++) {
      if (this.pos >= this.u8.length) throw new Error('EOF')
      const bit = (this.u8[this.pos] >>> (7 - this.bitPos)) & 1
      val = (val << 1) | bit
      this.bitPos++
      if (this.bitPos === 8) {
        this.bitPos = 0
        this.pos++
      }
    }
    return val
  }
  readVarUint() {
    let res = 0,
      mult = 1
    for (let i = 0; i < 6; i++) {
      const b = this.read(8)
      res += (b & 0x7f) * mult
      if ((b & 0x80) === 0) return res
      mult *= 128
    }
    throw new Error('BAD_VARINT')
  }
}
