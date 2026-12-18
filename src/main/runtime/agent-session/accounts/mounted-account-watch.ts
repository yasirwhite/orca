import { createHash } from 'node:crypto'
import { basename, dirname } from 'node:path'
import { agentSessionAccountHomePath } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionTurnCompletion } from '../../../../shared/agent-session/view/agent-session-turn-completion-wire'
import { isNativeLocalLocation } from '../../../../shared/execution-host/execution-host'
import {
  listMountedAccounts,
  mountedAccountIdentityFromHome,
  mountedAccountWatchRoot,
  type MountedAccount
} from '../../../agent-session/accounts/mounted-accounts'
import { credentialPath, requireMount } from '../../../agent-session/accounts/mounted-login-files'
import type { StructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type { AgentSessionRecordStore } from '../records/agent-session-record-store'
import {
  classifyMountedAccountFailure,
  safeAccountWatchLine,
  type WatchedAccountFailure
} from './mounted-account-watch-failure'
import {
  accountFailureStatus,
  accountWatchPage,
  drainMountedAccountWatch,
  mountedAccountWatchSnapshot,
  persistMountedAccountWatchOutcome,
  type AccountWatchIdentity
} from './mounted-account-watch-store'

let observedTurns = Promise.resolve()

function watchIdentity(record: AgentSessionRecord): AccountWatchIdentity | null {
  const { provider } = record
  if ((provider !== 'claude' && provider !== 'codex') || !isNativeLocalLocation(record.location)) {
    return null
  }
  const home = agentSessionAccountHomePath(record.accountHome)
  const mounted = home && mountedAccountIdentityFromHome(home)
  return mounted ? { account: mounted.id, generation: mounted.generation, provider } : null
}

function registeredIdentity(entry: MountedAccount): AccountWatchIdentity {
  return { account: entry.id, generation: basename(entry.configHome), provider: entry.provider }
}

function chatTitle(record: AgentSessionRecord): string {
  return safeAccountWatchLine(record.conversationName ?? '').slice(0, 160) || 'Chat'
}

async function accountFailure(
  completion: AgentSessionTurnCompletion,
  identity: AccountWatchIdentity
): Promise<WatchedAccountFailure | null> {
  const fact = completion.failure
  if (completion.outcome !== 'failure' || !fact) {
    return null
  }
  const result = classifyMountedAccountFailure(fact, identity.provider, false)
  if (!result || result.cause === 'login_unreachable' || result.cause === 'usage_limit') {
    return result
  }
  const accounts = await listMountedAccounts()
  const entry = accounts.find(
    (account) =>
      account.id === identity.account &&
      account.provider === identity.provider &&
      basename(account.configHome) === identity.generation
  )
  if (!entry) {
    return result
  }
  try {
    await requireMount(dirname(entry.folder))
    await credentialPath(entry)
  } catch {
    return { cause: 'login_unreachable', error: result.error }
  }
  return classifyMountedAccountFailure(fact, identity.provider, entry.kind === 'claude-api-key')
}

function turnKey(completion: AgentSessionTurnCompletion): string {
  return createHash('sha256')
    .update(
      JSON.stringify([completion.sessionId, completion.journalCursor?.epoch, completion.turnId])
    )
    .digest('hex')
}

async function recordCompletion(
  record: AgentSessionRecord,
  completion: AgentSessionTurnCompletion
) {
  const account = watchIdentity(record)
  if (!account) {
    return
  }
  const occurredAt = completion.completedAt
  if (completion.outcome === 'success') {
    await persistMountedAccountWatchOutcome({ kind: 'success', account, occurredAt })
    return
  }
  const failure = await accountFailure(completion, account)
  if (failure) {
    await persistMountedAccountWatchOutcome({
      kind: 'failure',
      event: {
        ...account,
        ...failure,
        key: turnKey(completion),
        sessionId: completion.sessionId,
        title: chatTitle(record),
        occurredAt
      }
    })
  }
}

export function installMountedAccountWatch(
  host: Pick<StructuredAgentSessionHost, 'subscribeTurnCompletions'>,
  store: Pick<AgentSessionRecordStore, 'getRecord'>,
  logger: StructuredAgentSessionLogger
): (() => Promise<void>) | undefined {
  if (!mountedAccountWatchRoot()) {
    return undefined
  }
  const stop = host.subscribeTurnCompletions({
    id: 'host-mounted-account-watch',
    includeHeld: true,
    emit: (event) => {
      if (event.type !== 'completion') {
        return
      }
      const { completion } = event
      const record = store.getRecord(completion.sessionId)
      if (record) {
        observedTurns = observedTurns
          .then(() => recordCompletion(record, completion))
          .catch(() => {
            logger.warn('Could not save a mounted account outcome', {
              scope: 'mounted-account-watch'
            })
          })
      }
    }
  })
  return async () => {
    stop()
    await observedTurns
    await drainMountedAccountWatch()
  }
}

export async function mountedAccountFailureStatus(account: MountedAccount) {
  await observedTurns
  return accountFailureStatus(await mountedAccountWatchSnapshot(), registeredIdentity(account))
}

export async function mountedAccountWatchStatus(
  store: Pick<
    AgentSessionRecordStore,
    'getRecord' | 'listVisibleSessionIds' | 'listBackgroundSessionIds'
  >,
  after: number
) {
  await observedTurns
  const [registered, snapshot] = await Promise.all([
    listMountedAccounts(),
    mountedAccountWatchSnapshot()
  ])
  const sessions = new Set([...store.listVisibleSessionIds(), ...store.listBackgroundSessionIds()])
  const bindings = [...sessions].flatMap((sessionId) => {
    const record = store.getRecord(sessionId)
    const identity = record && watchIdentity(record)
    if (!record || !identity) {
      return []
    }
    return [{ ...identity, sessionId, title: chatTitle(record) }]
  })
  return {
    ...accountWatchPage(snapshot, after),
    accounts: registered.map((account) => {
      const identity = registeredIdentity(account)
      return {
        provider: account.provider,
        account: account.id,
        kind: account.kind,
        chats: bindings.filter(
          (binding) =>
            binding.account === identity.account && binding.generation === identity.generation
        ).length,
        ...accountFailureStatus(snapshot, identity)
      }
    }),
    chats: bindings.map(({ generation: _generation, ...chat }) => chat)
  }
}
