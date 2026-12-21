// maxlength counts UTF-16 code units. An individual unit may occupy up to
// three UTF-8 bytes, so 24 Chinese characters require 72 bytes in v1.
export const MAX_SEED_LENGTH = 24
export const MAX_SEED_BYTES = MAX_SEED_LENGTH * 3

export function validateSeed(value: string) {
  const seed = value.trim()
  if (!seed || seed.length > MAX_SEED_LENGTH)
    throw new Error(`种子长度应在 1 到 ${MAX_SEED_LENGTH} 个字符之间`)
  const bytes = new TextEncoder().encode(seed)
  if (new TextDecoder().decode(bytes) !== seed) throw new Error('地图种子含有无效字符')
  return seed
}
