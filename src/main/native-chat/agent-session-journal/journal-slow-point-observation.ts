import { createHash } from 'node:crypto'
import { recordLongJournalReadSnapshot, reportSlowReaderReply } from './journal-read-snapshot-span'
import type {
  JournalSqlReaderOperation,
  JournalSqlReaderReply
} from './journal-sql-reader-protocol'

function tag(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('hex').slice(0, 12)
}

export function reportReaderReply(
  reply: JournalSqlReaderReply,
  operation?: JournalSqlReaderOperation
): void {
  reportSlowReaderReply(
    reply,
    operation?.kind,
    operation?.kind === 'point' ? operation.request.operation.kind : undefined,
    operation?.kind === 'point' && reply.snapshotMs !== undefined
      ? tag(operation.request.sessionId)
      : undefined
  )
}

export function watchSlowPoint(
  operation: JournalSqlReaderOperation,
  isPosted: () => boolean
): () => void {
  if (operation.kind !== 'point') {
    return () => {}
  }
  const started = performance.now()
  const timer = setTimeout(() => {
    recordLongJournalReadSnapshot('reader-pool', performance.now() - started, 'point-pending', {
      pointKind: operation.request.operation.kind,
      sessionTag: tag(operation.request.sessionId),
      readPhase: isPosted() ? 'posted-to-reader' : 'waiting-for-reader'
    })
  }, 5100)
  timer.unref()
  return () => clearTimeout(timer)
}
