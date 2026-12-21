/** Read a required, densely populated entry. Sparse stores use an explicit fallback instead. */
export function requiredAt<T>(entries: readonly T[], index: number): T {
  const value = entries[index]
  if (value === undefined) throw new RangeError(`索引 ${index} 超出长度为 ${entries.length} 的数组`)
  return value
}
