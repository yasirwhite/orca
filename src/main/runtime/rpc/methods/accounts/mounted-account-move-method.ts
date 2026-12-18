import { MountedAccountMoveParams } from '../../../../../shared/rpc-contract/accounts/accounts-params'
import { defineMethod, notShared } from '../../core'
import { requireInstalledStructuredHost } from '../structured-sessions/creation/structured-agent-session-gate'
import { mintAgentSessionOperationId } from '../../../orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import {
  sendAgentTurn,
  type StructuredSessionTurn
} from '../../../orchestration/turn-delivery/send-agent-turn'

const CONTINUATION =
  'Resume the latest unfinished task from this conversation. Pick up where it stopped and finish the requested work.'

export const MOUNTED_ACCOUNT_MOVE_METHOD = defineMethod({
  name: 'accounts.mountMove',
  ...notShared('accounts-admin'),
  params: MountedAccountMoveParams,
  handler: async (input, ctx) => {
    if (ctx.clientKind !== undefined) {
      throw new Error('Move mounted accounts on the Orca host.')
    }
    const host = await requireInstalledStructuredHost(ctx, input.sessionId)
    const { fence, epoch, ...moved } = await host.mutations.moveMountedAccount(input)
    const turn: StructuredSessionTurn = {
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: CONTINUATION }] },
      operationId: mintAgentSessionOperationId(Date.now()),
      expectedRuntimeFence: fence,
      expectedEpoch: epoch,
      delivery: 'queue',
      personsMessage: true
    }
    try {
      const sent = await sendAgentTurn({
        kind: 'structured-session',
        host,
        sessionId: moved.sessionId,
        callerKey: 'trusted-local:mounted-account-move',
        admissionOnly: true,
        turn
      })
      if (sent.kind === 'refused') {
        return {
          status: 'continuation-refused',
          ...moved,
          continuation: CONTINUATION,
          reason: sent.refusal.code
        }
      }
      if (sent.kind === 'sent' && sent.submission?.dispatchState === 'rejected') {
        return {
          status: 'continuation-refused',
          ...moved,
          continuation: CONTINUATION,
          reason: 'dispatch_rejected'
        }
      }
      const delivery = sent.kind === 'queued' ? 'queued' : 'admitted'
      return {
        status: 'moved',
        ...moved,
        continuation: CONTINUATION,
        delivery,
        clientMessageId: sent.clientMessageId
      }
    } catch {
      return { status: 'continuation-unknown', ...moved, continuation: CONTINUATION }
    }
  }
})
