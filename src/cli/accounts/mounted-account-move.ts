import { getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { rejectRemoteSelectionFlags } from '../dispatch/remote-selection-flag-rejection'
import { printResult } from '../output/command-result-output'
import { ORCA_SESSION_ADDRESS_PREFIX } from '../../shared/agent-session/identity/orca-session-address-prefix'
import { normalizeAgentReference } from '../tab-reference/copied-tab-reference'

type MountedMoveResult = {
  status: 'moved' | 'continuation-refused' | 'continuation-unknown'
  sessionId: string
  accountId: string
  continuation: string
  delivery?: 'queued' | 'admitted'
  reason?: string
}

export const mountMoveAccount: CommandHandler = async (ctx) => {
  rejectRemoteSelectionFlags(
    ctx.flags,
    '`orca account mount-move`. Run it on the host that owns the chat.'
  )
  const address = normalizeAgentReference(getRequiredStringFlag(ctx.flags, 'session-id'))
  const result = await ctx.client.call<MountedMoveResult>('accounts.mountMove', {
    sessionId: address.startsWith(ORCA_SESSION_ADDRESS_PREFIX)
      ? address.slice(ORCA_SESSION_ADDRESS_PREFIX.length)
      : address,
    folder: getRequiredStringFlag(ctx.flags, 'folder'),
    force: ctx.flags.get('force') === true
  })
  printResult(result, ctx.json, (moved) => {
    const first = `Moved ${moved.sessionId} to ${moved.accountId}.`
    const outcome =
      moved.status === 'moved'
        ? `Continuation ${moved.delivery}: ${moved.continuation}`
        : moved.status === 'continuation-refused'
          ? `Continuation refused (${moved.reason}): ${moved.continuation}`
          : 'Continuation outcome is unknown. Check the chat before sending anything again.'
    return `${first}\n${outcome}`
  })
  if (result.result.status !== 'moved') {
    process.exitCode = 1
  }
}
