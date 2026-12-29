import { contactHeat } from '../thermal/physics'

interface Edge {
  a: object
  b: object
  heat: number
  apply: (q: number) => void
}
// The sum of all equalisation weights on a finite body must not
// exceed unity. Use one symmetric limiter on both ends of each edge.
export class Contacts {
  private weights = new Map<object, number>()
  private edges: Edge[] = []
  add(
    a: object,
    b: object,
    ta: number,
    tb: number,
    ca: number,
    cb: number,
    k: number,
    dt: number,
    apply: Edge['apply'],
  ) {
    if (ta === tb || k <= 0 || ca <= 0 || cb <= 0) return
    const cap = contactHeat(1, ca, cb, k, dt)
    const fraction = cap * (1 / ca + 1 / cb)
    this.weights.set(a, (this.weights.get(a) ?? 0) + fraction)
    this.weights.set(b, (this.weights.get(b) ?? 0) + fraction)
    this.edges.push({ a, b, heat: cap * (ta - tb), apply })
  }
  commit() {
    for (const e of this.edges) e.apply(e.heat / Math.max(1, this.weights.get(e.a)!, this.weights.get(e.b)!))
    this.edges.length = 0
    this.weights.clear()
  }
}
