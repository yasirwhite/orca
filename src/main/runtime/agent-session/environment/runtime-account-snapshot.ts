import { hasAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { getManagedDataAccountService } from '../../../managed-data-accounts/service'
import type { AccountsSnapshot, RuntimeAccountServices } from './runtime-account-services'

export type RuntimeAccountsStreamSnapshot = {
  snapshot: AccountsSnapshot
  generations: readonly [number, number]
  usageRevision: number
}

export function readStreamDataAccountsSnapshot(): Pick<AccountsSnapshot, 'opencode' | 'devin'> {
  const snapshot: Pick<AccountsSnapshot, 'opencode' | 'devin'> = {}
  if (hasAppEnvironment()) {
    const service = getManagedDataAccountService()
    for (const provider of ['opencode', 'devin'] as const) {
      try {
        snapshot[provider] = service.list(provider)
      } catch {
        // Optional unavailable evidence must not swallow another provider's committed change.
      }
    }
  }
  return snapshot
}

export function claudeSelectionTouchesApiKey(
  state: AccountsSnapshot['claude'],
  before: string | null,
  after: string | null
): boolean {
  return state.accounts.some(
    (entry) => entry.authMethod === 'api-key' && (entry.id === before || entry.id === after)
  )
}

/** Older mobile clients use a strict Claude auth-method enum; their roster must still decode. */
export function accountsSnapshotForMobile(snapshot: AccountsSnapshot): AccountsSnapshot {
  if (!snapshot.claude.accounts.some((account) => account.authMethod === 'api-key')) {
    return snapshot
  }
  return {
    ...snapshot,
    claude: {
      ...snapshot.claude,
      accounts: snapshot.claude.accounts.map((account) =>
        account.authMethod === 'api-key'
          ? { ...account, authMethod: 'unknown' as const, apiKeyAccount: true as const }
          : account
      )
    }
  }
}

export async function readRuntimeAccountsSnapshot(
  services: RuntimeAccountServices,
  dataAccounts: () => Pick<AccountsSnapshot, 'opencode' | 'devin'>
): Promise<RuntimeAccountsStreamSnapshot> {
  const { claudeAccounts, codexAccounts, rateLimits } = services
  let revision = 0
  const changed = (): void => {
    revision++
  }
  const unsubscribers = [claudeAccounts, codexAccounts].map((accounts) =>
    accounts.onAccountRenamed(changed)
  )
  if (hasAppEnvironment()) {
    unsubscribers.push(getManagedDataAccountService().onChanged(changed))
  }
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const beforeRevision = revision
      const generations = rateLimits.getAccountRefreshGenerations()
      const accounts = {
        ...dataAccounts(),
        claude: await claudeAccounts.listAccountsAsync(),
        codex: await codexAccounts.listAccounts()
      }
      const { rateLimits: usage, usageRevision } = await rateLimits.getStateForAccountStream()
      const currentGenerations = rateLimits.getAccountRefreshGenerations()
      if (
        beforeRevision === revision &&
        generations.every((generation, index) => generation === currentGenerations[index])
      ) {
        return { snapshot: { ...accounts, rateLimits: usage }, generations, usageRevision }
      }
    }
    throw new Error('Accounts changed while reading the snapshot. Try again.')
  } finally {
    unsubscribers.forEach((unsubscribe) => unsubscribe())
  }
}
