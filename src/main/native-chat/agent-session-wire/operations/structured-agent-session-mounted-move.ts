import {
  isMountedAccountHome,
  mountedAccountById
} from '../../../agent-session/accounts/mounted-accounts'
import { mountedAccountFailureStatus } from '../../../runtime/agent-session/accounts/mounted-account-watch'
import { isNativeLocalLocation } from '../../../../shared/execution-host/execution-host'
import { agentSessionAccountHomePath } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { StructuredAgentSessionMutationContext } from './structured-agent-session-mutation-context'
import {
  commitProviderSwitchOnRecord,
  sessionOwesWorkForProviderSwitch
} from './structured-agent-session-provider-switch-commit'
import { keepMountedAccountNativeHistory } from './structured-agent-session-mounted-history'

export async function moveStructuredSessionMountedAccount(
  context: StructuredAgentSessionMutationContext,
  input: { sessionId: string; folder: string; force: boolean }
) {
  const { sessionId } = input
  return context.serialize(sessionId, async () => {
    const { store } = context.deps
    const before = store.requireWritableRecord(sessionId)
    const { provider } = before
    const from = agentSessionAccountHomePath(before.accountHome)
    if (
      (provider !== 'claude' && provider !== 'codex') ||
      !from ||
      !isMountedAccountHome(from) ||
      !isNativeLocalLocation(before.location)
    ) {
      throw new Error('This command requires a box chat with a mounted account.')
    }
    const target = await mountedAccountById(input.folder, provider)
    if (target.configHome === from) {
      throw new Error('This chat already uses that account. No continuation was sent.')
    }
    if (!input.force && (await mountedAccountFailureStatus(target)).failing) {
      throw new Error('The destination account is failing. Choose another account or use --force.')
    }
    const session = await context.openConversation(sessionId)
    if (!session || (await sessionOwesWorkForProviderSwitch(context, sessionId, session))) {
      throw new Error('The chat still has active work. Wait for its turn or provider to settle.')
    }
    if (session.child) {
      await context.stopAgent(sessionId, { cause: 'evict', resting: true })
    }
    const current = store.requireWritableRecord(sessionId)
    if (
      session.child ||
      current.rewind?.phase === 'prepared' ||
      current.rewind?.phase === 'provider-succeeded' ||
      current.lease.ownerProcess !== null ||
      current.lease.claimStatus !== 'released' ||
      (await sessionOwesWorkForProviderSwitch(context, sessionId, session))
    ) {
      throw new Error(
        'The chat did not release its previous provider safely. The account was kept.'
      )
    }
    const nativeHistory = await keepMountedAccountNativeHistory({
      record: current,
      records: store.listRecords(),
      provider,
      sourceHome: from,
      destinationHome: target.configHome
    })
    const { epoch } = await session.journal.reads.cursor()
    if ((await mountedAccountById(input.folder, provider)).configHome !== target.configHome) {
      throw new Error('The destination account was replaced during the move.')
    }
    const updated = await commitProviderSwitchOnRecord(context, sessionId, session, current, {
      provider,
      accountHome: {
        variable: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
        path: target.configHome
      },
      options: current.options,
      permissionMode: current.permissionMode,
      ...(nativeHistory ? { keepNativeContext: true } : {})
    })
    return {
      sessionId,
      accountId: target.id,
      provider,
      history: nativeHistory ? 'native' : 'journal-handoff',
      fence: updated.lease.runtimeFence,
      epoch
    }
  })
}
