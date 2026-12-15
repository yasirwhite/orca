import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RpcContext } from '../core'
import { MCP_SERVER_SIGN_IN_METHODS } from './mcp-servers-sign-in'

const { onHost, mcpServerSignInKey, connectBotToolSignIn } = vi.hoisted(() => ({
  onHost: vi.fn((_context: RpcContext, work: () => Promise<unknown>) => work()),
  mcpServerSignInKey: vi.fn(),
  connectBotToolSignIn: vi.fn()
}))

vi.mock('./mcp-servers', () => ({ onHost }))
vi.mock('./bots-tools-owned-sign-in', () => ({
  inHostWords: (work: () => Promise<unknown>) => work()
}))
vi.mock('../../../mcp-servers/mcp-host-list-sign-in', () => ({
  mcpServerSignInKey,
  noSignIn: () => new Error('Orca doesn’t sign in to this server.')
}))
vi.mock('../../../bots/tool-oauth/bot-tool-sign-in-flows', () => ({ connectBotToolSignIn }))
vi.mock('../../../bots/tool-oauth/bot-tool-sign-in-attempts', () => ({}))

const open = MCP_SERVER_SIGN_IN_METHODS.find((method) => method.name === 'mcpServers.signIn.open')!
const params = { id: 'example-server' }

function context(extra: Partial<RpcContext> = {}): RpcContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: host state is mocked at the RPC boundary.
  return { caller: { kind: 'local-cli' }, callerScope: { kind: 'owner' }, ...extra } as RpcContext
}

afterEach(() => vi.clearAllMocks())

describe('mcpServers.signIn.open', () => {
  it('refuses callers outside the local owner socket before reading any server state', async () => {
    for (const untrusted of [
      context({ caller: undefined }),
      context({ caller: { kind: 'desktop' } }),
      context({ callerScope: undefined }),
      context({ callerScope: { kind: 'mobile' } }),
      context({ callerScope: { kind: 'runtime-paired', grants: ['desktop-control'] } }),
      context({ pairedDeviceId: 'device' }),
      context({ caller: { kind: 'paired-device', deviceId: 'device' } }),
      context({ caller: { kind: 'paired-device', deviceId: 'device', agent: true } }),
      context({ plugin: { key: 'plugin', name: 'Plugin' } })
    ]) {
      await expect(open.handler(params, untrusted)).rejects.toMatchObject({
        code: 'mcp_server_not_for_caller'
      })
    }
    expect(onHost).not.toHaveBeenCalled()
    expect(mcpServerSignInKey).not.toHaveBeenCalled()
    expect(connectBotToolSignIn).not.toHaveBeenCalled()
  })

  it('opens a saved server via the native flow and returns only a receipt', async () => {
    const key = { folder: 'fixture', credentialId: 'credential-fixture' }
    const signal = new AbortController().signal
    mcpServerSignInKey.mockResolvedValueOnce(key)
    connectBotToolSignIn.mockResolvedValueOnce({
      attemptId: 'fixture-attempt',
      authorizationOrigin: 'https://login.example.test'
    })

    await expect(open.handler(params, context({ signal }))).resolves.toEqual({ opened: true })
    expect(mcpServerSignInKey).toHaveBeenCalledWith(params.id, undefined, { signal })
    expect(connectBotToolSignIn).toHaveBeenCalledWith(key)
  })

  it('does not open a browser for a server without an OAuth entry', async () => {
    mcpServerSignInKey.mockResolvedValueOnce(null)

    await expect(open.handler(params, context())).rejects.toThrow('Orca doesn’t sign in')
    expect(connectBotToolSignIn).not.toHaveBeenCalled()
  })
})
