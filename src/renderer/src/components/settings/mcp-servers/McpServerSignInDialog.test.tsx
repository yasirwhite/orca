// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { McpServerSignInDialog } from './McpServerSignInDialog'

const { openPage, start, wait, cancel, copy, success, error } = vi.hoisted(() => ({
  openPage: vi.fn(),
  start: vi.fn(),
  wait: vi.fn(),
  cancel: vi.fn(),
  copy: vi.fn(),
  success: vi.fn(),
  error: vi.fn()
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, text: string) => text
}))
vi.mock('@/components/bots/apps/BotToolAppRow', () => ({ BotToolLogo: () => null }))
vi.mock('@/components/bots/SignInAddressPaste', () => ({ SignInAddressPaste: () => null }))
vi.mock('@/components/bots/bot-tools-client', () => ({
  botToolErrorMessage: () => 'Sign-in failed'
}))
vi.mock('@/components/bots/bot-tool-host-sign-in', () => ({ BotToolPasteRefused: Error }))
vi.mock('@/app-shell/chrome/desktop-window-chrome', () => ({
  isPairedWebClientWindow: () => false
}))
vi.mock('@/components/bots/bot-tool-sign-in-state', () => ({ openBotToolSignInPage: openPage }))
vi.mock('@/runtime/mcp-servers/mcp-servers-client', () => ({
  startMcpServerSignIn: start,
  waitMcpServerSignIn: wait,
  cancelMcpServerSignIn: cancel,
  finishMcpServerSignIn: vi.fn()
}))
vi.mock('@/runtime/mcp-servers/remote-oauth-loopback', () => ({ openOwnedRemoteLoopback: vi.fn() }))
vi.mock('./mcp-server-sign-in-relay', () => ({ finishRelayedMcpSignIn: vi.fn() }))
vi.mock('./mcp-server-words', () => ({ mcpServerTitle: (name: string) => name }))
vi.mock('./use-mcp-servers', () => ({ useStableMcpTarget: (target: unknown) => target }))
vi.mock('sonner', () => ({ toast: { success, error } }))

const authPage = 'https://login.example.test/authorize?state=test-state'
const server = { id: 'example-server', name: 'Example', detail: 'HTTP' }
const target = { kind: 'local' } as const
const previousApi = Object.getOwnPropertyDescriptor(window, 'api')

beforeEach(() => {
  vi.resetAllMocks()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { ui: { writeClipboardText: copy } }
  })
  start.mockResolvedValue({
    state: 'waiting',
    authorizationUrl: authPage,
    flowId: 'example-flow',
    revision: 1,
    expiresAt: Date.now() + 60_000
  })
  wait.mockReturnValue(new Promise(() => {}))
})

afterEach(() => {
  cleanup()
  if (previousApi) {
    Object.defineProperty(window, 'api', previousApi)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
})

it('copies only the in-flight link without exposing it or reopening the OAuth flow', async () => {
  copy.mockResolvedValue(undefined)
  const close = vi.fn()
  render(
    <McpServerSignInDialog
      target={target}
      hostName="This computer"
      server={server}
      onClose={close}
    />
  )

  const copyButton = await screen.findByRole('button', { name: 'Copy sign-in link' })
  const openAgain = screen.getByRole('button', { name: 'Open page again' })
  expect(document.body.textContent).not.toContain(authPage)

  fireEvent.click(copyButton)
  await waitFor(() =>
    expect(success).toHaveBeenCalledWith('Link copied. Paste it into your browser.')
  )
  expect(copy).toHaveBeenCalledExactlyOnceWith(authPage)
  expect(start).toHaveBeenCalledTimes(1)
  expect(openPage).toHaveBeenCalledTimes(1)
  expect(cancel).not.toHaveBeenCalled()
  expect(close).not.toHaveBeenCalled()

  fireEvent.click(openAgain)
  expect(openPage).toHaveBeenNthCalledWith(2, authPage)
  expect(start).toHaveBeenCalledTimes(1)
})

it('reports clipboard failure without displaying the address or raw error', async () => {
  copy.mockRejectedValue(new Error(authPage))
  render(
    <McpServerSignInDialog
      target={target}
      hostName="This computer"
      server={server}
      onClose={vi.fn()}
    />
  )

  fireEvent.click(await screen.findByRole('button', { name: 'Copy sign-in link' }))

  await waitFor(() =>
    expect(error).toHaveBeenCalledExactlyOnceWith('Could not copy the sign-in link.')
  )
  expect(document.body.textContent).not.toContain(authPage)
  expect(success).not.toHaveBeenCalled()
})
