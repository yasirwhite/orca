import type { z } from 'zod'
import { getStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { structuredAgentSessionPayloadFingerprint } from '../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { STANDARD_SERVICE_TIER } from '../../../../../../shared/agent-session/options/reconciliation/structured-agent-session-effective-tier'
import { WorkerConfigureParams } from '../../../../../../shared/rpc-contract/orchestration/orchestration-worker-control-params'
import type { AgentSessionOptionsResult } from '../../../../../../shared/agent-session/options/protocol/agent-session-options-result'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { mintAgentSessionOperationId } from '../../../../orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { holdStructuredWorker } from '../../../../orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import type { RpcContext } from '../../../core'
import { defineOrchestrationMethod } from '../access/orchestration-method-access'
import { resolveDispatchCreator } from '../runs/dispatch-creator'
import { orchestrationCallerIdentity } from '../runs/run-scope'
import { resolveStructuredWorkerForDispatch } from '../structured-workers/orchestration-structured-worker-lifecycle'

type WorkerConfigurePick = Pick<z.infer<typeof WorkerConfigureParams>, 'key' | 'value'>

function requireWorkerConfigureAccess(ctx: RpcContext, dispatchId: string) {
  const { runtime, orchestrationCaller } = ctx
  const db = runtime.getOrchestrationDb()
  const attested = runtime.verifyOrchestrationCompatibilityCaller(
    ctx.orchestrationCompatibilityEvidence
  )
  const address = orchestrationCaller?.address ?? attested?.terminalHandle
  const dispatch = db.getDispatchContextById(dispatchId)
  if (!address || !dispatch || orchestrationCaller?.kind === 'peer') {
    throw new OrchestrationError(
      'consumer_fenced',
      'Configure a worker from its Run coordinator or the Orca agent that created it.'
    )
  }
  const caller = orchestrationCallerIdentity(runtime, {
    handle: address,
    paneKey: attested?.paneKey,
    session: orchestrationCaller
  })
  const creator = resolveDispatchCreator(runtime, address, orchestrationCaller)
  const creatorDispatch = db.resolveCreatorDispatchId(creator)
  if (
    !db.getCoordinatedRun(caller, dispatch.run_id) &&
    !(
      creatorDispatch &&
      creatorDispatch === dispatch.creator_dispatch_id &&
      creatorDispatch !== dispatch.id &&
      db.getDispatchContextById(creatorDispatch)?.run_id === dispatch.run_id
    )
  ) {
    throw new OrchestrationError(
      'consumer_fenced',
      'Configure a worker from its Run coordinator or the Orca agent that created it.'
    )
  }
  if (
    dispatch.status !== 'dispatched' ||
    db.getWorkerDispatch(dispatchId)?.state !== 'ready' ||
    db.getFederatedDispatch(dispatchId)
  ) {
    throw new OrchestrationError(
      'dispatch_inactive',
      `Dispatch ${dispatchId} is not an active local worker.`
    )
  }
  return { address, db }
}

function requireWorkerChat(ctx: RpcContext, dispatchId: string) {
  const { address, db } = requireWorkerConfigureAccess(ctx, dispatchId)
  const identity = resolveStructuredWorkerForDispatch(db, dispatchId)
  if (!identity) {
    throw new OrchestrationError(
      'invalid_argument',
      'This command requires a Codex chat worker on this Orca host.'
    )
  }
  const custody = holdStructuredWorker(identity, db)
  if (custody.kind === 'unverifiable') {
    throw custody.refusal
  }
  const resource = db.getWorkerTerminalResourceByOwner(dispatchId)
  if (
    custody.kind !== 'held' ||
    resource?.terminal_handle !== identity.handle ||
    (resource.release_state !== 'not_requested' && resource.release_state !== 'retained')
  ) {
    throw new OrchestrationError(
      'dispatch_inactive',
      `Dispatch ${dispatchId} no longer holds this chat.`
    )
  }
  const { sessionId, record } = custody.running
  const host = getStructuredAgentSessionHost()
  if (record.provider !== 'codex' || !host || host.sessionAgent(sessionId) !== 'codex') {
    throw new OrchestrationError(
      'invalid_argument',
      'This command requires a Codex chat worker on this Orca host.'
    )
  }
  return { address, host, sessionId, fence: record.currentFence }
}

export function assertCodexWorkerConfigurePick(
  options: AgentSessionOptionsResult,
  { key, value }: WorkerConfigurePick
): void {
  if (key === 'serviceTier' && value === STANDARD_SERVICE_TIER) {
    return
  }
  const model = options.models.find((candidate) => candidate.id === options.current.model)
  const supported = key === 'effort' ? model?.efforts : model?.serviceTiers
  if (supported?.some((choice) => choice.value === value)) {
    return
  }
  const label = key === 'effort' ? 'reasoning effort' : 'speed tier'
  throw new OrchestrationError(
    'invalid_argument',
    supported?.length
      ? `${model?.id} does not list ${value} for ${label}. Choose ${supported.map((choice) => choice.value).join(', ')}.`
      : `Orca could not verify ${value} for this Codex chat's ${label}. Open its model picker to check supported options.`
  )
}

export const ORCHESTRATION_WORKER_CONFIGURE_METHODS = [
  defineOrchestrationMethod({
    name: 'orchestration.workerConfigure',
    access: { kind: 'localOnly', caller: 'from', targets: { dispatch: 'dispatch' } },
    permission: 'workspace',
    share: 'not-shared',
    params: WorkerConfigureParams,
    handler: async ({ dispatch, key, value }, ctx) => {
      const { address, host, sessionId, fence } = requireWorkerChat(ctx, dispatch)
      const fields = { key, value }
      const options = await host.readOptions(sessionId, { readsWithoutModel: true })
      assertCodexWorkerConfigurePick(options, fields)
      const current = requireWorkerChat(ctx, dispatch)
      if (current.host !== host || current.sessionId !== sessionId || current.fence !== fence) {
        throw new OrchestrationError(
          'consumer_fenced',
          'The worker chat changed. Retry on the current Dispatch.'
        )
      }
      const result = await host.setOption(
        { callerKey: `orchestration:worker-configure:${address}` },
        {
          envelope: {
            sessionId,
            clientOperationId: mintAgentSessionOperationId(Date.now()),
            expectedRuntimeFence: fence,
            payloadFingerprint: structuredAgentSessionPayloadFingerprint({
              method: 'agentSession.setOption',
              sessionId,
              fields
            })
          },
          ...fields
        }
      )
      if (!result.ok) {
        throw new OrchestrationError(result.refusal.code, result.refusal.message)
      }
      return { dispatchId: dispatch, option: key, value, appliesTo: 'newly accepted turns' }
    }
  })
]
