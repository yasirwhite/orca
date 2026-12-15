import { beforeEach, describe, expect, it, vi } from 'vitest'

const { resolveDirect, injectKey } = vi.hoisted(() => ({
  resolveDirect: vi.fn(),
  injectKey: vi.fn()
}))
vi.mock('./direct-claude-pty', () => ({ resolveDirectClaudePty: resolveDirect }))
vi.mock('../../../claude-accounts/runtime-auth/claude-api-key-launch', () => ({
  withClaudeApiKeyLaunchEnv: injectKey
}))
import { applyTerminalProjectEnvironment } from './terminal-project-env'

const options = () => ({
  input: {
    args: {},
    store: undefined,
    preAdoptedStablePane: false,
    claudeAuth: { apiKeyAccount: true, configDir: 'private-profile', envPatch: {} },
    cwd: 'workspace'
  },
  spawnOptions: { cols: 80, rows: 24, command: 'claude --help', env: {} },
  env: {},
  launchCommand: 'claude --help',
  isLocalHostShell: true,
  shell: 'cmd' as const
})

beforeEach(() => {
  resolveDirect
    .mockReset()
    .mockResolvedValue({ executable: 'C:\\bin\\claude.exe', argv: ['--help'] })
  injectKey.mockReset().mockResolvedValue({ ANTHROPIC_API_KEY: 'synthetic' })
})

describe('API-key PTY isolation', () => {
  it('sets a direct executable and removes the reusable shell command', async () => {
    const args = options()
    await applyTerminalProjectEnvironment(args as never)
    expect(args.spawnOptions).toMatchObject({
      directProcess: { executable: 'C:\\bin\\claude.exe', argv: ['--help'] },
      env: { ANTHROPIC_API_KEY: 'synthetic' }
    })
    expect(args.spawnOptions).not.toHaveProperty('command')
    expect(
      JSON.stringify((args.spawnOptions as { directProcess?: unknown }).directProcess)
    ).not.toContain('synthetic')
  })

  it('does not decrypt or modify a non-Claude launch', async () => {
    const args = options()
    args.input.claudeAuth = null as never
    await applyTerminalProjectEnvironment(args as never)
    expect(resolveDirect).not.toHaveBeenCalled()
    expect(injectKey).not.toHaveBeenCalled()
    expect(args.spawnOptions.command).toBe('claude --help')
  })

  it('refuses an unresolved direct executable before decrypting', async () => {
    const args = options()
    resolveDirect.mockRejectedValue(new Error('unsupported'))
    await expect(applyTerminalProjectEnvironment(args as never)).rejects.toThrow('unsupported')
    expect(injectKey).not.toHaveBeenCalled()
    expect(args.spawnOptions.env).toEqual({})
  })

  it('refuses unsupported terminal environments before decrypting', async () => {
    const args = options()
    args.isLocalHostShell = false
    await expect(applyTerminalProjectEnvironment(args as never)).rejects.toThrow(
      /unavailable in this terminal environment/
    )
    expect(resolveDirect).not.toHaveBeenCalled()
    expect(injectKey).not.toHaveBeenCalled()
  })
})
