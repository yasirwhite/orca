import { createHash } from 'node:crypto'
import type { StructuredAgentSessionMutationContext } from './structured-agent-session-mutation-context'

export function slowStopMonitor(
  context: StructuredAgentSessionMutationContext,
  sessionId: string,
  operationId: string
) {
  const stopCorrelation = createHash('sha256').update(operationId).digest('hex').slice(0, 16)
  const sessionTag = createHash('sha256').update(sessionId).digest('hex').slice(0, 12)
  return async <T>(phase: string, work: () => Promise<T>): Promise<T> => {
    const started = performance.now()
    let warned = false
    const timer = setTimeout(() => {
      warned = true
      context.deps.logger.warn('chat Stop phase is taking longer than expected', {
        scope: 'chat-stop-timing',
        stopCorrelation,
        sessionTag,
        phase,
        elapsedMs: Math.round(performance.now() - started)
      })
    }, 5000)
    timer.unref()
    try {
      return await work()
    } finally {
      clearTimeout(timer)
      if (warned) {
        context.deps.logger.warn('chat Stop phase finished', {
          scope: 'chat-stop-timing',
          stopCorrelation,
          sessionTag,
          phase,
          elapsedMs: Math.round(performance.now() - started)
        })
      }
    }
  }
}
