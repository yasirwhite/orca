import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { agentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { installClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-installed-router'
import { ClaudeProfileRouter } from '../../claude-accounts/profiles/routing/claude-profile-router'
import {
  claudeApiKeyFile,
  readClaudeApiKey
} from '../../claude-accounts/runtime-auth/claude-api-key'
import { createAgentModelCatalogFilePersistence } from '../../native-chat/agent-model-catalog/agent-model-catalog-persistence'
import { AgentModelCatalogStore } from '../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { createClaudeModelCatalogProbe, runClaudeListing } from './claude-model-catalog-probe'

vi.mock(import('../../claude-accounts/runtime-auth/claude-api-key'), async (importOriginal) => ({
  ...(await importOriginal()),
  readClaudeApiKey: vi.fn()
}))

it('authenticates both catalog probes as the pinned API-key account without affecting other homes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-claude-api-catalog-'))
  const apiKey = 'sk-ant-fixture-not-a-real-credential'
  const configuredEnv = { CLAUDE_CODE_USE_VERTEX: '1' }
  const router = new ClaudeProfileRouter({
    getSettings: () => ({
      claudeManagedAccounts: [
        {
          id: 'api-account',
          email: 'API key account',
          authMethod: 'api-key',
          managedAuthPath: '',
          createdAt: 0,
          updatedAt: 0,
          lastAuthenticatedAt: 0
        }
      ],
      activeClaudeManagedAccountId: null,
      activeClaudeManagedAccountIdsByRuntime: { host: null, wsl: {} },
      agentStatusHooksEnabled: false,
      disabledTuiAgents: []
    }),
    dataRoot: root,
    userHome: root,
    env: {}
  })
  const accountDir = router.accountHome('api-account')
  const otherDir = join(root, 'other-home')
  const executable = join(root, process.platform === 'win32' ? 'claude.cmd' : 'claude')
  const envs: NodeJS.ProcessEnv[] = []
  const deps = {
    resolveInheritedEnv: async () => ({ PATH: root, ...configuredEnv }),
    resolveCommand: () => ({ command: executable, prefixArgs: [] }),
    resolveAuthPolicy: () => ({ account: 'managed' as const }),
    runListing: vi.fn<
      NonNullable<Parameters<typeof createClaudeModelCatalogProbe>[0]['runListing']>
    >(async (_request, options) => {
      const env = options.inheritedEnv ?? {}
      envs.push(env)
      const replies = {
        'orca-model-discovery': { models: [{ value: 'fixture-model' }] },
        'orca-model-settings': { applied: {}, effective: {} },
        'orca-signin-discovery': {
          account: {
            tokenSource: 'none',
            apiKeySource: env.ANTHROPIC_API_KEY ? 'ANTHROPIC_API_KEY' : 'none'
          }
        }
      }
      return Object.entries(replies)
        .map(([requestId, result]) =>
          JSON.stringify({
            type: 'control_response',
            response: { subtype: 'success', request_id: requestId, response: result }
          })
        )
        .join('\n')
    })
  }
  const probe = createClaudeModelCatalogProbe(deps)
  const home = (path: string) =>
    agentSessionAccountHome({ accountHomeVariable: 'CLAUDE_CONFIG_DIR' }, path)
  installClaudeProfileRouter(router)
  const readKey = vi.mocked(readClaudeApiKey)
  try {
    await mkdir(accountDir, { recursive: true })
    await writeFile(executable, '', { mode: 0o755 })
    const resolved = await probe.resolve!(home(accountDir), root, 'snapshot')
    expect(readKey).not.toHaveBeenCalled()
    await writeFile(claudeApiKeyFile(accountDir), 'sealed-fixture')
    const updated = await probe.resolve!(home(accountDir), root, 'snapshot')
    expect(updated.inputStamp).not.toBe(resolved.inputStamp)
    expect(updated.identity).toEqual(resolved.identity)
    expect(readKey).not.toHaveBeenCalled()

    readKey.mockResolvedValueOnce(apiKey)
    const result = await updated.run()
    expect(result.accountKnown).toBe(true)
    expect(result.unavailable).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain(apiKey)
    expect(envs[0]).toMatchObject({
      ANTHROPIC_API_KEY: apiKey,
      ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
      CLAUDE_CODE_USE_VERTEX: '0'
    })

    readKey.mockResolvedValueOnce(apiKey)
    await runClaudeListing(deps, {
      accountHomePath: accountDir,
      cwd: root,
      site: 'test',
      stdin: ''
    })
    expect(envs[1].ANTHROPIC_API_KEY).toBe(apiKey)
    expect(readKey).toHaveBeenCalledTimes(2)

    const otherResult = await probe(home(otherDir), { cwd: root })
    expect(otherResult.unavailable).toEqual({ reason: 'notSignedIn', account: 'managed' })
    expect(envs[2].ANTHROPIC_API_KEY).toBeUndefined()
    expect(envs[2].CLAUDE_CODE_USE_VERTEX).toBe('1')
    expect(readKey).toHaveBeenCalledTimes(2)

    readKey.mockRejectedValueOnce(new Error('The Anthropic API key is unavailable.'))
    await expect(updated.run()).rejects.toThrow('The Anthropic API key is unavailable.')
    expect(deps.runListing).toHaveBeenCalledTimes(3)
  } finally {
    installClaudeProfileRouter(undefined)
    readKey.mockReset()
    await rm(root, { recursive: true, force: true })
  }
})

it('re-stamps the Claude catalog when the gateway model cache changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-claude-catalog-stamp-'))
  try {
    const executable = join(root, process.platform === 'win32' ? 'claude.cmd' : 'claude')
    await writeFile(executable, '', { mode: 0o755 })
    const accountDir = join(root, 'account')
    const gatewayModels = join(accountDir, 'cache', 'gateway-models.json')
    await mkdir(join(accountDir, 'cache'), { recursive: true })
    await writeFile(join(accountDir, 'settings.json'), '{}')
    const probe = createClaudeModelCatalogProbe({
      resolveInheritedEnv: async () => ({ PATH: root }),
      resolveCommand: () => ({ command: executable, prefixArgs: [] }),
      resolveAuthPolicy: () => ({ account: 'system' })
    })
    const stamp = async () =>
      (
        await probe.resolveLegacy?.(
          agentSessionAccountHome({ accountHomeVariable: 'CLAUDE_CONFIG_DIR' }, accountDir),
          undefined,
          'snapshot'
        )
      )?.inputStamp

    const missing = await stamp()
    const listing = '{"baseUrl":"http://gw","fetchedAt":1,"models":[{"id":"claude-a"}]}'
    await writeFile(gatewayModels, listing)
    const cached = await stamp()
    expect(cached).not.toBe(missing)
    await writeFile(gatewayModels, listing)
    expect(await stamp()).toBe(cached)
    await writeFile(
      gatewayModels,
      '{"baseUrl":"http://gw","fetchedAt":2,"models":[{"id":"claude-a"},{"id":"claude-b"}]}'
    )
    expect(await stamp()).not.toBe(cached)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('rediscovers after editing the Claude --settings file in place and when it is missing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-claude-external-settings-'))
  let persistence: ReturnType<typeof createAgentModelCatalogFilePersistence> | undefined
  try {
    const executable = join(root, process.platform === 'win32' ? 'claude.cmd' : 'claude')
    await writeFile(executable, '', { mode: 0o755 })
    const launchDirectory = join(root, 'workspace')
    await mkdir(launchDirectory)
    const settingsArgument = '{extra settings.json'
    const settings = join(launchDirectory, settingsArgument)
    await writeFile(settings, '{"model":"first"}')
    const probe = createClaudeModelCatalogProbe({
      resolveInheritedEnv: async () => ({ PATH: root }),
      resolveCommand: () => ({ command: executable, prefixArgs: [] }),
      resolveLaunchArgs: () => [`--settings=${settingsArgument}`],
      resolveAuthPolicy: () => ({ account: 'system' })
    })
    const home = agentSessionAccountHome({ accountHomeVariable: 'CLAUDE_CONFIG_DIR' }, root)
    let probeCount = 0
    const restart = async () => {
      await persistence?.close()
      persistence = createAgentModelCatalogFilePersistence(root)
      const store = new AgentModelCatalogStore()
      await store.attachPersistence(persistence)
      const resolved = await probe.resolve!(home, root, 'snapshot', undefined, launchDirectory)
      store.observeInputs('catalog', resolved.inputStamp)
      if (store.probeDue('catalog')) {
        await store.refresh('catalog', 'claude', async () => {
          probeCount += 1
          return {
            models: [{ id: 'fixture', label: 'Fixture', isDefault: true, efforts: [] }],
            complete: true,
            origin: 'probe'
          }
        })
      }
      await store.flushPersistence()
      return { stamp: resolved.inputStamp, identity: resolved.identity }
    }

    const saved = await restart()
    expect(await restart()).toEqual(saved)
    const beforeEdit = probeCount

    await writeFile(settings, '{"model":"second model"}')
    const edited = await restart()
    expect(edited.identity).toEqual(saved.identity)
    expect(probeCount - beforeEdit, 'same-path edit must launch a discovery probe').toBe(1)
    expect(edited.stamp).toBeUndefined()
    expect(await restart()).toEqual(edited)

    await rm(settings)
    expect((await restart()).stamp).toBeUndefined()
    expect((await restart()).stamp).toBeUndefined()
    expect(probeCount).toBe(6)
  } finally {
    await persistence?.close()
    await rm(root, { recursive: true, force: true })
  }
})
