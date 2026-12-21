// Entries use the same simulation clock as building telemetry. Never persist them.
type Receipt = { time: number; amount: number }
export function recordIncome(log: Receipt[], time: number, amount: number) {
  const last = log.at(-1)
  if (last?.time === time) last.amount += amount
  else log.push({ time, amount })
  while (log.length && log[0]!.time <= time - 60) log.shift()
}

export function incomeBars(log: Receipt[], time: number) {
  const bars = Array<number>(12).fill(0)
  for (const e of log) {
    const index = 11 - Math.floor((time - e.time) / 5)
    if (index >= 0 && index < bars.length) bars[index] = (bars[index] ?? 0) + e.amount
  }
  return bars
}
