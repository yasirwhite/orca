import { assertCodexLaunchTier } from '../../../../agent-launch/codex-launch-service-tier'
import { decideAgentLaunchIntentMode } from '../../../../agent-launch/agent-launch-intent-mode'
/** Resolve selectors and validate terminal reuse without creating a surface. */

import type {
  AgentLaunchIntent,
  AgentLaunchTarget,
  AgentLaunchModeReceipt
} from '../../../../../shared/agent-launch/contracts/agent-launch-intent'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { assertTerminalLaunchAdmissible } from '../../../../agent-launch/agent-launch-surface-factories'
import type { AgentLaunchParams } from '../../../../../shared/rpc-contract/agent-launch/agent-launch-params'
import { resolveAgentLaunchModeOnHost } from '../../../../agent-launch/agent-launch-mode'
import { assertTuiAgentLaunchEnabled } from '../../../../agent-launch/disabled-agent-launch-refusal'
import {
  mountedAccountById,
  type MountedAccount
} from '../../../../agent-session/accounts/mounted-accounts'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

import type { EarlyAgentLaunchTab } from './agent-launch-tab-publication'

type ResolvedAgentLaunchIntent = Omit<AgentLaunchIntent, 'sessionOptions'> & {
  sessionOptions?: Readonly<NonNullable<AgentLaunchParams['sessionOptions']>>
}

export function isMountedAgentLaunch(target: AgentLaunchParams['target']): boolean {
  return target.kind === 'existing' && target.worktree.startsWith('mounted:')
}

/** The existing CLI passes an opaque selector. Resolve its project using normal host workspace lookup. */
async function resolveMountedLaunch(
  params: AgentLaunchParams,
  runtime: OrcaRuntimeService
): Promise<{ params: AgentLaunchParams; mountedAccount: MountedAccount } | null> {
  if (!isMountedAgentLaunch(params.target) || params.target.kind !== 'existing') {
    return null
  }
  const match = /^mounted:([a-z0-9][a-z0-9-]{0,63}):(path:\/[^\0\r\n]*)$/.exec(
    params.target.worktree
  )
  if (!match || match[0] !== params.target.worktree) {
    throw new Error('Use mounted:<account-id>:path:<absolute project path>.')
  }
  if (params.agent !== 'claude' && params.agent !== 'codex') {
    throw new Error('Mounted accounts require Claude or Codex.')
  }
  if (params.surface === 'terminal' || params.reuseTerminal || params.cwd || params.accountEnv) {
    throw new Error('Mounted accounts require a new structured chat in the selected workspace.')
  }
  const workspace = await runtime.showManagedWorktree(match[2], LOCAL_EXECUTION_HOST_ID, {
    matchFolders: true
  })
  return {
    mountedAccount: await mountedAccountById(match[1], params.agent),
    params: {
      ...params,
      surface: 'chat',
      target: { kind: 'existing', worktree: `id:${workspace.id}` }
    }
  }
}

/** Resolve the selector once to avoid id:id: prefixes below the executor.
 * Use launch scope: floating workspaces have no Git worktree record, and folder rows are synthetic. */
async function agentLaunchTarget(
  params: AgentLaunchParams,
  runtime: Pick<OrcaRuntimeService, 'showTerminalWorkspaceLaunchScope'>
): Promise<AgentLaunchTarget> {
  if (params.target.kind !== 'existing') {
    return { kind: params.target.kind, create: { ...params.target.create } }
  }
  const workspace = await runtime.showTerminalWorkspaceLaunchScope(params.target.worktree)
  return {
    kind: 'existing',
    worktree: workspace.id,
    workspacePath: workspace.path,
    connectionId: workspace.connectionId
  }
}

async function agentLaunchIntent(
  params: AgentLaunchParams,
  runtime: OrcaRuntimeService,
  /** The pane of a tab already shown for this launch; the spawn must land in it. */
  publishedPaneKey: string | undefined
): Promise<ResolvedAgentLaunchIntent> {
  const paneKey = publishedPaneKey ?? params.paneKey
  return {
    agent: params.agent,
    target: await agentLaunchTarget(params, runtime),
    ...(params.prompt ? { prompt: params.prompt } : {}),
    ...(params.sessionOptions ? { sessionOptions: params.sessionOptions } : {}),
    ...(params.chatOptions ? { chatOptions: params.chatOptions } : {}),
    ...(params.reuseTerminal ? { reuseTerminal: params.reuseTerminal } : {}),
    // `null` means "no arguments" and must survive; only absence falls back to the settings default.
    ...(params.agentArgs !== undefined ? { agentArgs: params.agentArgs } : {}),
    ...(params.cwd ? { cwd: params.cwd } : {}),
    ...(params.launchSource ? { launchSource: params.launchSource } : {}),
    ...(paneKey ? { paneKey } : {}),
    ...(params.sessionId ? { sessionId: params.sessionId } : {}),
    ...(params.accountEnv ? { accountEnv: params.accountEnv } : {}),
    ...(params.nativeChatDefault !== undefined
      ? { nativeChatDefault: params.nativeChatDefault }
      : {}),
    ...(params.surface ? { surface: params.surface } : {})
  }
}

async function validateReusedTerminal(
  intent: AgentLaunchIntent,
  runtime: Pick<
    OrcaRuntimeService,
    'showTerminal' | 'isTerminalRunningAgent' | 'isTerminalLaunchStarting'
  >
): Promise<void> {
  if (!intent.reuseTerminal) {
    return
  }
  if (intent.target.kind !== 'existing') {
    throw new Error('agent_launch_reuse_requires_existing_workspace')
  }
  const terminal = await runtime.showTerminal(intent.reuseTerminal.handle)
  if (terminal.worktreeId !== intent.target.worktree) {
    throw new Error('agent_launch_terminal_worktree_mismatch')
  }
  const { handle } = intent.reuseTerminal
  if (
    !runtime.isTerminalLaunchStarting(handle, intent.agent) &&
    !(await runtime.isTerminalRunningAgent(handle))
  ) {
    throw new Error('agent_launch_terminal_not_running_agent')
  }
}

/** Resolve and validate before creation so a throw proves failed rather than unknown in the ledger. */
export async function resolveUnlaunchedIntent(
  params: AgentLaunchParams,
  runtime: OrcaRuntimeService,
  early: EarlyAgentLaunchTab | null,
  modeOptions: { terminalOnly?: boolean; callerRendersStructured?: boolean } = {}
): Promise<{
  intent: ResolvedAgentLaunchIntent
  decidedMode: AgentLaunchModeReceipt
  mountedAccount?: MountedAccount
}> {
  // Before any workspace exists; a reused terminal already runs its agent, so only new launches refuse.
  if (!params.reuseTerminal) {
    assertTuiAgentLaunchEnabled(
      params.agent,
      runtime.requireStore().getSettings().disabledTuiAgents
    )
  }
  const mounted = await resolveMountedLaunch(params, runtime)
  const intent = await agentLaunchIntent(mounted?.params ?? params, runtime, early?.paneKey)
  if (mounted && intent.target.kind === 'existing' && intent.target.connectionId) {
    throw new Error('Mounted accounts require a workspace on this host.')
  }
  if (
    intent.launchSource === 'cli' &&
    intent.agent === 'codex' &&
    intent.sessionOptions?.serviceTier &&
    intent.sessionOptions.model
  ) {
    await assertCodexLaunchTier(
      runtime,
      intent.sessionOptions.model,
      intent.sessionOptions.serviceTier,
      intent.target.kind === 'existing' ? intent.target.worktree : undefined
    )
  }
  await validateReusedTerminal(intent, runtime)
  const preflight = decideAgentLaunchIntentMode({ intent, runtime, ...modeOptions })
  const decidedMode =
    intent.target.kind === 'existing'
      ? await resolveAgentLaunchModeOnHost(
          runtime,
          preflight,
          { worktreeId: intent.target.worktree },
          intent.agent,
          undefined,
          {
            phase: 'before-effects',
            agent: intent.agent,
            workspacePath: intent.target.workspacePath,
            cwd: intent.cwd
          }
        )
      : preflight
  if (mounted && decidedMode.mode !== 'structured') {
    throw new Error('Mounted accounts require a structured chat.')
  }
  assertTerminalLaunchAdmissible(intent, decidedMode.mode)
  return { intent, decidedMode, ...(mounted ? { mountedAccount: mounted.mountedAccount } : {}) }
}
