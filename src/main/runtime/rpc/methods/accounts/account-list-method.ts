import { defineMethod, notShared } from '../../core'
import type { RateLimitService } from '../../../../rate-limits/service/rate-limit-service'
import { accountsSnapshotForMobile } from '../../../agent-session/environment/runtime-account-snapshot'
import {
  ListAccountsParams,
  type ExplicitUsageRefreshProvider
} from '../../../../../shared/rpc-contract/accounts/accounts-params'
import { withTimeout } from '../../../../../shared/concurrency/promise-timeout-fallback'

// Why 10s: well under the CLI's 60s request timeout even when several Codex homes probe slowly.
const STALE_USAGE_WAIT_MS = 10_000

async function refreshExplicitProviderUsage(
  rateLimits: RateLimitService | null,
  provider: ExplicitUsageRefreshProvider
): Promise<void> {
  if (!rateLimits) {
    return
  }
  if (provider === 'claude' || provider === 'codex') {
    const state = await rateLimits.getState()
    await Promise.all(
      provider === 'claude'
        ? [
            rateLimits.refreshClaudeForTarget(state.claudeTarget, true),
            rateLimits.fetchInactiveClaudeAccountsOnOpen(false, true)
          ]
        : [
            rateLimits.refreshCodexForUser(state.codexTarget),
            rateLimits.fetchInactiveCodexAccountsOnOpen()
          ]
    )
    return
  }
  const byProvider: Record<
    Exclude<ExplicitUsageRefreshProvider, 'claude' | 'codex'>,
    () => Promise<unknown>
  > = {
    antigravity: async () => {
      await rateLimits.refreshAntigravity({ allowDisabled: false })
      void rateLimits.fetchInactiveAntigravityAccountsOnOpen(true).catch(() => {})
    },
    kimi: () => rateLimits.refreshKimi(),
    grok: () => rateLimits.refreshGrok(),
    cursor: () => rateLimits.refreshCursor(),
    copilot: () => rateLimits.refreshCopilot(),
    'opencode-go': () => rateLimits.refreshOpenCodeGo(),
    zcode: () => rateLimits.refreshZcode(),
    deepseek: () => rateLimits.refreshDeepSeek()
  }
  await byProvider[provider]()
}

export const ACCOUNT_LIST_METHOD = defineMethod({
  name: 'accounts.list',
  ...notShared('workspace'),
  params: ListAccountsParams,
  handler: async (params, { runtime, clientKind }) => {
    // Refresh before replying: unfocused desktop polling and unopened account caches can leave mobile usage stale.
    if (params.refreshProvider) {
      await refreshExplicitProviderUsage(runtime.getUsageRateLimits(), params.refreshProvider)
    } else if (params.refreshUsage) {
      await runtime.refreshAccountsForMobile(params.displayedAccounts)
    } else if (params.refreshStaleUsage) {
      // Slow inactive-account probes keep running; the caller gets what settled in time.
      await withTimeout(
        runtime.refreshAccountsForMobileSubscriber(),
        STALE_USAGE_WAIT_MS,
        undefined
      )
    }
    const snapshot = await runtime.getAccountsSnapshot()
    return clientKind === 'mobile' ? accountsSnapshotForMobile(snapshot) : snapshot
  }
})
