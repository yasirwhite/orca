import { homedir } from 'node:os'
import { CLAUDE_PROFILE_POINTER_ENV } from '../../../../shared/agent-accounts/claude/claude-profile-routing'
import { withClaudeApiKeyLaunchEnv } from '../../../claude-accounts/runtime-auth/claude-api-key-launch'
import { resolveDirectClaudePty } from './direct-claude-pty'
import type { AgentStartupShell } from '../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import type { PtySpawnOptions } from '../../../providers/pty/provider-contract'
import type { PtySpawnLaunchOptionsInput } from './spawn-options-assembly'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'
import type { Store } from '../../../persistence/loading-store/store'
import {
  mergeProjectEnvDefaults,
  resolveProjectRuntimeContext
} from '../../../runtime/project-context/project-runtime-context-resolver'

function hasProjectSecretStoreMethods(
  store: unknown
): store is Pick<Store, 'getRepo' | 'getProjects' | 'getProjectHostSetups'> {
  return (
    Boolean(store) &&
    typeof store === 'object' &&
    store !== null &&
    'getRepo' in store &&
    typeof store.getRepo === 'function' &&
    'getProjects' in store &&
    typeof store.getProjects === 'function' &&
    'getProjectHostSetups' in store &&
    typeof store.getProjectHostSetups === 'function'
  )
}

export async function injectTerminalProjectEnv(args: {
  store: unknown
  worktreeId: string | undefined
  spawnOptions: { env?: Record<string, string> }
  env: Record<string, string> | undefined
}): Promise<void> {
  if (!args.worktreeId || !hasProjectSecretStoreMethods(args.store)) {
    return
  }
  const repoId = getRepoIdFromWorktreeId(args.worktreeId)
  const { env: projectEnv } = await resolveProjectRuntimeContext({
    store: args.store,
    repoId,
    principal: { kind: 'user-terminal' },
    stage: 'runtime',
    timeoutMs: 3_500
  })
  mergeProjectEnvDefaults(projectEnv, args.spawnOptions, args.env)
}

export async function applyTerminalProjectEnvironment(args: {
  input: PtySpawnLaunchOptionsInput
  spawnOptions: PtySpawnOptions
  env: Record<string, string>
  launchCommand: string | undefined
  isLocalHostShell: boolean
  shell: AgentStartupShell
}): Promise<void> {
  const { input, spawnOptions, env, launchCommand, isLocalHostShell, shell } = args
  await injectTerminalProjectEnv({
    store: input.store,
    worktreeId: input.args.worktreeId,
    spawnOptions,
    env
  })
  if (
    !isLocalHostShell &&
    !input.preAdoptedStablePane &&
    input.claudeAuth?.apiKeyAccount &&
    launchCommand
  ) {
    throw new Error('The Anthropic API key account is unavailable in this terminal environment.')
  }
  if (
    isLocalHostShell &&
    !input.preAdoptedStablePane &&
    input.claudeAuth?.apiKeyAccount &&
    launchCommand
  ) {
    // An API key must not enter a reusable terminal shell.
    const directProcess = await resolveDirectClaudePty(launchCommand, shell, {
      ...env,
      ...spawnOptions.env
    })
    spawnOptions.env = await withClaudeApiKeyLaunchEnv(
      { ...spawnOptions.env, ...input.claudeAuth.envPatch, [CLAUDE_PROFILE_POINTER_ENV]: '' },
      input.claudeAuth.configDir,
      input.cwd ?? homedir(),
      /(?:^|[\s'"])--settings(?:[\s='"]|$)/.test(launchCommand)
    )
    spawnOptions.directProcess = directProcess
    delete spawnOptions.command
    const pinned = ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CONFIG_DIR']
    spawnOptions.envToDelete = spawnOptions.envToDelete?.filter(
      (name) => !pinned.includes(process.platform === 'win32' ? name.toUpperCase() : name)
    )
  }
}
