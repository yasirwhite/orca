import type { WebContents } from 'electron'
import {
  HOST_ACCOUNT_SIGN_IN_SETTLED_PHASES,
  isHostAccountSignInPage,
  type HostAccountSignInPrompt,
  type HostAccountSignInStatus
} from '../../../shared/agent-accounts/host-account-sign-in-types'
import { CLAUDE_CLI_NOT_FOUND_MESSAGE } from '../../../shared/agent-accounts/claude/claude-sign-in-link'
import {
  HostAccountSignInCodeParams,
  HostAccountSignInFlowParams,
  HostAccountSignInStartParams,
  HostAccountSignInWaitParams
} from '../../../shared/rpc-contract/accounts/accounts-params'
import type { ClaudeAccountService } from '../../claude-accounts/service'
import { CLAUDE_PASTED_CODE_REJECTED_MESSAGE } from '../../claude-accounts/sign-in/claude-pasted-code-login'
import { CallerOwnedSignInFlows } from '../../runtime/caller-owned-sign-in-flows'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'

function readClaudeSignInCode(prompt: HostAccountSignInPrompt | undefined, code: string): string {
  const parts = code.split('#')
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Paste the full code from Claude, including everything after the #.')
  }
  const expectedState = prompt ? new URL(prompt.url).searchParams.get('state') : null
  if (expectedState && parts[1] !== expectedState) {
    throw new Error(
      'That code belongs to a different Claude sign-in. Open this sign-in link again.'
    )
  }
  return code
}

export function registerClaudeLocalSignInIpc(
  signIn: ClaudeAccountService['signInWithPastedCode'],
  ipc: IpcHandleRegistrar
): void {
  if (process.platform !== 'win32') {
    return
  }
  const flows = new CallerOwnedSignInFlows<
    'claude',
    HostAccountSignInPrompt,
    string,
    Pick<HostAccountSignInStatus, 'claude'>,
    string
  >(async (_provider, channel, accountId) => ({ claude: await signIn(channel, accountId, true) }), {
    startKey: (accountId) => accountId,
    acceptsPrompt: (provider, prompt) => isHostAccountSignInPage(provider, prompt.url),
    acceptsCode: (prompt) => prompt?.needsCode === true,
    readCode: readClaudeSignInCode,
    // CLI output may include credentials or sign-in URLs. Return only fixed messages.
    describeFailure: (error) => ({
      error: error.includes(CLAUDE_CLI_NOT_FOUND_MESSAGE)
        ? CLAUDE_CLI_NOT_FOUND_MESSAGE
        : CLAUDE_PASTED_CODE_REJECTED_MESSAGE
    }),
    busyMessage: 'A Claude sign-in is already running. Finish or cancel it first.'
  })
  const attached = new Map<number, { flowId: string; detach: () => void }>()

  function attach(sender: WebContents, flowId: string): void {
    const senderId = sender.id
    if (attached.get(senderId)?.flowId === flowId) {
      return
    }
    attached.get(senderId)?.detach()
    const detach = (): void => {
      sender.removeListener('destroyed', disconnect)
      sender.removeListener('render-process-gone', disconnect)
      sender.removeListener('did-navigate', disconnect)
      attached.delete(senderId)
    }
    const disconnect = (): void => {
      detach()
      void flows.cancel(String(senderId), flowId).catch(() => {})
    }
    sender.once('destroyed', disconnect)
    sender.once('render-process-gone', disconnect)
    sender.once('did-navigate', disconnect)
    attached.set(senderId, { flowId, detach })
  }

  function detachSettled(senderId: number, status: HostAccountSignInStatus): void {
    const current = attached.get(senderId)
    if (
      current?.flowId === status.flowId &&
      HOST_ACCOUNT_SIGN_IN_SETTLED_PHASES.has(status.phase)
    ) {
      current.detach()
    }
  }

  ipc.handle('claudeAccounts:localSignInStart', ({ sender }, input?: { accountId?: unknown }) => {
    const { accountId } = HostAccountSignInStartParams.parse({
      provider: 'claude',
      accountId: input?.accountId
    })
    const status = flows.start(String(sender.id), 'claude', accountId)
    attach(sender, status.flowId)
    return status
  })
  ipc.handle('claudeAccounts:localSignInWait', async ({ sender }, input: unknown) => {
    const { flowId, afterRevision } = HostAccountSignInWaitParams.parse(input)
    const senderId = sender.id
    const status = await flows.wait(String(senderId), flowId, afterRevision)
    detachSettled(senderId, status)
    return status
  })
  ipc.handle('claudeAccounts:localSignInSubmitCode', ({ sender }, input: unknown) => {
    const { flowId, code } = HostAccountSignInCodeParams.parse(input)
    return flows.submitCode(String(sender.id), flowId, code)
  })
  ipc.handle('claudeAccounts:localSignInCancel', async ({ sender }, input: unknown) => {
    const { flowId } = HostAccountSignInFlowParams.parse(input)
    const senderId = sender.id
    const status = await flows.cancel(String(senderId), flowId)
    detachSettled(senderId, status)
    return status
  })
}
