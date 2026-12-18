import {
  isLegacyAgentSessionAccountHome,
  type AgentSessionAccountHome,
  type LegacyAgentSessionAccountHome
} from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type {
  AgentSessionExecutionLocation,
  AgentSessionRecord
} from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { isNativeLocalLocation } from '../../../../shared/execution-host/execution-host'
import {
  isMountedAccountHome,
  mountedAccountForHome,
  type MountedAccount
} from '../../../agent-session/accounts/mounted-accounts'
import type { CodexPreparedLaunchAccount } from '../../../codex/structured/launch/codex-structured-launch-resolution'
import type { StructuredAgentSessionCreateIntentInput } from '../../agent-session/ownership/structured-agent-session-create-adoption'

export function readMountedSessionHome(
  home: AgentSessionAccountHome
): LegacyAgentSessionAccountHome | null {
  return isLegacyAgentSessionAccountHome(home) && isMountedAccountHome(home.path) ? home : null
}

export async function prepareMountedSessionHome(
  home: LegacyAgentSessionAccountHome,
  provider: AgentSessionRecord['provider']
): Promise<LegacyAgentSessionAccountHome | CodexPreparedLaunchAccount> {
  if (provider !== 'codex' && provider !== 'claude') {
    throw new Error('This chat requires its original mounted account provider.')
  }
  const mounted = await mountedAccountForHome(home.path, provider)
  if (!mounted) {
    throw new Error('This chat requires its original mounted account.')
  }
  return provider === 'codex'
    ? { home, route: 'managed', accountId: mounted.id, mounted: true }
    : home
}

export function assertMountedAccountCreateIntent(
  input: StructuredAgentSessionCreateIntentInput,
  mountedAccount?: MountedAccount
): void {
  if (
    mountedAccount &&
    (input.resumeFrom || input.forkFrom || mountedAccount.provider !== input.agent)
  ) {
    throw new Error('The mounted account requires a fresh chat for its provider.')
  }
}

export function assertMountedAccountLocation(
  location: AgentSessionExecutionLocation,
  mountedAccount?: MountedAccount
): void {
  if (mountedAccount && !isNativeLocalLocation(location)) {
    throw new Error('Mounted accounts require a workspace on this host.')
  }
}

export async function mountedSessionHomeForCreate(
  requested: MountedAccount
): Promise<LegacyAgentSessionAccountHome> {
  const mounted = await mountedAccountForHome(requested.configHome, requested.provider)
  if (!mounted) {
    throw new Error('The requested mounted account is no longer registered.')
  }
  return {
    path: mounted.configHome,
    variable: mounted.provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'
  }
}
