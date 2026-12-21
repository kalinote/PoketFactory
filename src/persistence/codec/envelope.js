export function crc8(u8) {
  let c = 0
  for (let i = 0; i < u8.length; i++) {
    c ^= u8[i]
    for (let b = 0; b < 8; b++) {
      c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff
    }
  }
  return c
}

export function toBase64Url(u8) {
  let bin = ''
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64Url(str) {
  const clean = str.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4))
  const bin = atob(clean + pad)
  const u8 = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
  return u8
}

export async function deflateRaw(u8) {
  if (typeof CompressionStream === 'undefined') return null
  try {
    const cs = new CompressionStream('deflate-raw')
    const writer = cs.writable.getWriter()
    writer.write(u8)
    writer.close()
    const buf = await new Response(cs.readable).arrayBuffer()
    return new Uint8Array(buf)
  } catch (_) {
    return null
  }
}

export async function inflateRaw(u8) {
  if (typeof DecompressionStream === 'undefined') throw new Error('NO_DECOMPRESS')
  const ds = new DecompressionStream('deflate-raw')
  const writer = ds.writable.getWriter()
  writer.write(u8)
  writer.close()
  const buf = await new Response(ds.readable).arrayBuffer()
  return new Uint8Array(buf)
}
