import { PF_VERSION } from '../version'

const MAX_BODY_BYTES = 16 * 1024 * 1024
const MAX_CODE_LENGTH = 2 + Math.ceil(((MAX_BODY_BYTES + 2) * 4) / 3)

export function crc8(bytes: Uint8Array) {
  let c = 0
  for (const byte of bytes) {
    c ^= byte
    for (let bit = 0; bit < 8; bit++) c = c & 128 ? ((c << 1) ^ 7) & 255 : (c << 1) & 255
  }
  return c
}

export function toBase64Url(bytes: Uint8Array) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x4000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64Url(value: string) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(normalized)
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

async function deflateRaw(bytes: Uint8Array<ArrayBuffer>) {
  if (typeof CompressionStream === 'undefined') return null
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    // v1 includes an uncompressed mode for browsers without deflate-raw.
    return null
  }
}

async function inflateRaw(bytes: Uint8Array<ArrayBuffer>) {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持解压存档')
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  let size = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BODY_BYTES) {
        await reader.cancel()
        throw new Error('存档解压后过大')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

/** PF + base64url of [version/deflate flag, body, CRC-8]. */
export async function encodeEnvelope(raw: Uint8Array<ArrayBuffer>) {
  if (raw.length > MAX_BODY_BYTES) throw new Error('工厂数据过大，无法导出')
  const compressed = await deflateRaw(raw)
  const body = compressed && compressed.length < raw.length ? compressed : raw
  const out = new Uint8Array(body.length + 2)
  out[0] = (PF_VERSION << 1) | (body === raw ? 0 : 1)
  out.set(body, 1)
  out[out.length - 1] = crc8(out.subarray(0, -1))
  return 'PF' + toBase64Url(out)
}

export async function decodeEnvelope(input: string) {
  if (input.length > MAX_CODE_LENGTH * 2) throw new Error('存档码过长')
  const code = input.replace(/\s+/g, '')
  if (!code.startsWith('PF') || code.length < 6) throw new Error('存档格式无效（需以 PF 开头）')
  if (code.length > MAX_CODE_LENGTH) throw new Error('存档码过长')
  let data: Uint8Array<ArrayBuffer>
  try {
    data = fromBase64Url(code.slice(2))
  } catch (cause) {
    throw new Error('存档编码损坏，无法解析', { cause })
  }
  const header = data[0]
  if (data.length < 3 || header === undefined) throw new Error('存档数据不完整')
  if (crc8(data.subarray(0, -1)) !== data.at(-1)) throw new Error('存档校验失败，请确认字符串完整无遗漏')
  if (header >>> 1 !== PF_VERSION) throw new Error('不支持此版本的存档码')
  const body = data.subarray(1, -1)
  if ((header & 1) === 0) return body
  try {
    return await inflateRaw(body)
  } catch (cause) {
    throw new Error('解压存档失败，当前浏览器不支持或数据损坏', { cause })
  }
}
