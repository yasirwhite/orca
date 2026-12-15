import { startSpan } from '../../observability/tracer'
import type { JournalSqlResponse } from './journal-sql-protocol'

export function recordJournalWriterDiagnostic(
  response: Extract<JournalSqlResponse, { type: 'writer-diagnostic' }>
): void {
  if (response.category === 'phase') {
    startSpan('agentSession.journal-writer-phase-slow', {
      attributes: {
        'journal_writer.phase': response.phase,
        'journal_writer.duration_ms': response.durationMs
      }
    }).end()
  } else {
    startSpan('agentSession.journal-writer-command-slow', {
      attributes: {
        'journal_writer.command_type': response.commandType,
        'journal_writer.operation': response.operation,
        'journal_writer.step_kinds': response.stepKinds,
        'journal_writer.batch_index': response.batchIndex,
        'journal_writer.duration_ms': response.durationMs
      }
    }).end()
  }
}
