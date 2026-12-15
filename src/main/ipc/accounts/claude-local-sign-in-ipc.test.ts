import { EventEmitter } from 'node:events'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeRateLimitAccountsState } from '../../../shared/agent-accounts/managed-account-types'
import type { HostAccountSignInChannel } from '../../../shared/agent-accounts/host-account-sign-in-types'
import type { IpcHandleListener } from '../lazy-ipc-handle-group'
import { registerClaudeLocalSignInIpc } from './claude-local-sign-in-ipc'

const FIXTURE_URL = 'https://claude.com/cai/oauth/authorize?state=fixture-state'
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!

function makeSender(id: number) {
  return Object.assign(new EventEmitter(), { id })
}

function setup() {
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  const accounts = { accounts: [] } as unknown as ClaudeRateLimitAccountsState
  const receiveCode = vi.fn()
  const abortFlow = vi.fn()
  const signIn = vi.fn(async (channel: HostAccountSignInChannel) => {
    channel.signal.addEventListener('abort', abortFlow, { once: true })
    channel.onPrompt({ url: FIXTURE_URL, userCode: null, needsCode: true })
    receiveCode(await channel.nextCode())
    return accounts
  })
  const handlers = new Map<string, IpcHandleListener>()
  registerClaudeLocalSignInIpc(signIn, {
    handle: (channel, handler) => handlers.set(channel, handler)
  })
  const owner = makeSender(1)
  const call = (method: string, args?: unknown, sender = owner) =>
    handlers.get(`claudeAccounts:localSignIn${method}`)!(
      { sender } as unknown as IpcMainInvokeEvent,
      args
    )
  return { accounts, receiveCode, abortFlow, signIn, owner, call }
}

describe('Windows desktop Claude sign-in', () => {
  afterEach(() => {
    Object.defineProperty(process, 'platform', platform)
  })

  it('accepts the complete code only from the initiating window for the same prompt', async () => {
    const { accounts, receiveCode, signIn, owner, call } = setup()
    const started = call('Start', { accountId: 'saved' }) as { flowId: string }
    const { flowId } = started
    expect(signIn).toHaveBeenCalledWith(expect.anything(), 'saved', true)
    expect(() =>
      call('SubmitCode', { flowId, code: 'fixture-code#fixture-state' }, makeSender(2))
    ).toThrow('no longer active')
    expect(() => call('SubmitCode', { flowId, code: 'fixture-code' })).toThrow('full code')
    expect(() => call('SubmitCode', { flowId, code: 'fixture-code#other-state' })).toThrow(
      'different Claude sign-in'
    )
    expect(receiveCode).not.toHaveBeenCalled()
    expect(call('SubmitCode', { flowId, code: 'fixture-code#fixture-state' })).toMatchObject({
      phase: 'verifying',
      prompt: undefined
    })
    await expect(call('Wait', { flowId, afterRevision: 3 })).resolves.toMatchObject({
      phase: 'signedIn',
      claude: accounts,
      prompt: undefined
    })
    expect(receiveCode).toHaveBeenCalledExactlyOnceWith('fixture-code#fixture-state')
    expect(owner.listenerCount('destroyed')).toBe(0)
  })

  it('cancels its pending process when the originating window disconnects', async () => {
    const { receiveCode, abortFlow, owner, call } = setup()
    const { flowId } = call('Start') as { flowId: string }
    owner.emit('destroyed')
    await expect(call('Wait', { flowId, afterRevision: 2 })).resolves.toMatchObject({
      phase: 'cancelled'
    })
    expect(abortFlow).toHaveBeenCalledOnce()
    expect(receiveCode).not.toHaveBeenCalled()
  })
})
