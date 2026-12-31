import { Kernel } from './kernel'
import type { Request, Answer } from './protocol'

const kernel = new Kernel()
const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<Request>) => void
  postMessage: (answer: Answer, transfer: Transferable[]) => void
}
scope.onmessage = ({ data }) => {
  try {
    const result = kernel.execute(data, (commit) => scope.postMessage(commit, []))
    const buffer = result.kind === 'accepted' ? result.delta?.packet.data.buffer : undefined
    scope.postMessage(result, buffer ? [buffer] : [])
  } catch {
    const { seq, world, target } = data
    scope.postMessage({ kind: 'rejected', seq, world, target, reason: 'exception' }, [])
  }
}
