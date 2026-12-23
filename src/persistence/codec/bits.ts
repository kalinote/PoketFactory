import { requiredAt } from '@/core/collections'

// Network byte order, independent of the browser CPU. Keep sub-SL traces
// and true vacuum distinct, including in very small closed spaces.
const float = new DataView(new ArrayBuffer(8))
const MAX_VAR_UINT = 2 ** 42 - 1

/** PF v1 packs fields MSB first. Variable integers store seven data bits per byte. */
export class BitWriter {
  private readonly bytes: number[] = []
  private current = 0
  private used = 0

  write(value: number, width: number) {
    if (!Number.isInteger(width) || width < 1 || width > 32 || !Number.isFinite(value))
      throw new Error('无效的存档字段')
    for (let i = width - 1; i >= 0; i--) {
      this.current = (this.current << 1) | ((value >>> i) & 1)
      if (++this.used === 8) {
        this.bytes.push(this.current)
        this.current = 0
        this.used = 0
      }
    }
  }

  writeVarUint(value: number) {
    let n = Math.max(0, Math.floor(value))
    if (!Number.isFinite(value) || n > MAX_VAR_UINT) throw new Error('存档数值超出 v1 支持范围')
    while (n >= 128) {
      this.write((n & 127) | 128, 8)
      n = Math.floor(n / 128)
    }
    this.write(n, 8)
  }

  writeFloat(value: number) {
    if (!Number.isFinite(value)) throw new Error('无效的存档浮点数')
    float.setFloat64(0, value)
    this.write(float.getUint32(0), 32)
    this.write(float.getUint32(4), 32)
  }

  writeBytes(bytes: Uint8Array) {
    this.writeVarUint(bytes.length)
    for (const byte of bytes) this.write(byte, 8)
  }

  finish() {
    const out = new Uint8Array(this.bytes.length + (this.used > 0 ? 1 : 0))
    out.set(this.bytes)
    if (this.used > 0) out[this.bytes.length] = this.current << (8 - this.used)
    return out
  }
}

export class BitReader {
  private offset = 0
  private readonly bytes: Uint8Array
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
  }

  private get remaining() {
    return this.bytes.length * 8 - this.offset
  }

  read(width: number) {
    if (!Number.isInteger(width) || width < 1 || width > 32 || width > this.remaining)
      throw new Error('存档数据不完整')
    let value = 0
    for (let i = 0; i < width; i++) {
      const bit = (requiredAt(this.bytes, this.offset >>> 3) >>> (7 - (this.offset & 7))) & 1
      value = (value << 1) | bit
      this.offset++
    }
    return value >>> 0
  }

  readVarUint(limit = MAX_VAR_UINT) {
    let value = 0
    for (let i = 0; i < 6; i++) {
      const byte = this.read(8)
      value += (byte & 127) * 128 ** i
      if (value > limit) throw new Error('存档数值超出范围')
      if ((byte & 128) === 0) return value
    }
    throw new Error('存档数字编码无效')
  }

  readFloat() {
    float.setUint32(0, this.read(32))
    float.setUint32(4, this.read(32))
    const value = float.getFloat64(0)
    if (!Number.isFinite(value)) throw new Error('无效的存档浮点数')
    return value
  }

  readText(maxBytes: number) {
    const length = this.readVarUint(maxBytes)
    if (this.remaining < length * 8) throw new Error('存档文本不完整')
    const data = new Uint8Array(length)
    for (let i = 0; i < length; i++) data[i] = this.read(8)
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  }

  finish() {
    // An encoder may leave zero padding only in the last byte.
    if (this.remaining >= 8 || (this.remaining > 0 && this.read(this.remaining) !== 0))
      throw new Error('存档尾部数据异常')
  }
}
