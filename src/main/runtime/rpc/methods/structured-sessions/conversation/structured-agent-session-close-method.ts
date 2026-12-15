import { defineLayoutWriteMethod } from '../../../layout-write-method'
import { callerTabPerson } from '../../../../../bots/team-share/teammate-rules'
import { OptionsParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-continue-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-rename-params'
import '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-queued-edit-params'
import {
  requireStructuredCapability,
  requireStructuredCleanupHost
} from '../creation/structured-agent-session-gate'
import { runsForBot } from '../../../../../bots/bot-session-tabs'
import { getStructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { noteStructuredAgentSessionClose } from '../creation/structured-agent-session-close-before-create'
import {
  captureStructuredSessionSurface,
  retireCapturedStructuredSessionSurface
} from '../../../../agent-session/lifecycle/structured-agent-session-close'
import { closeStructuredAgentSessionChild } from '../../../../agent-session/lifecycle/structured-agent-session-close'
import { requireStructuredSessionHost } from '../creation/structured-agent-session-gate'
import { structuredWorkerHostScope } from '../../../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'

export const STRUCTURED_AGENT_SESSION_CLOSE_IDLE_METHOD = defineLayoutWriteMethod({
  name: 'agentSession.closeIdle',
  permission: 'workspace',
  share: 'not-shared',
  params: OptionsParams,
  handler: async (params, ctx) => {
    if (ctx.caller?.kind === 'paired-device') {
      throw new Error('Close the chat from the Orca host where it runs.')
    }
    const host = requireStructuredSessionHost(ctx, params.sessionId)
    const record = host.deps.store.getConversation(params.sessionId)
    if (!record) {
      throw new Error('No chat with that session ID exists on this host.')
    }
    if (!structuredWorkerHostScope(record.location)) {
      throw new Error('Close the chat from the Orca host where it runs.')
    }
    const result = await closeStructuredAgentSessionChild(params.sessionId, {
      runtime: ctx.runtime,
      closesHeldTab: true,
      admitClose: (work) => work.sessionId === params.sessionId && work.state === 'idle'
    })
    if (!result.stopped) {
      throw new Error(result.reason ?? 'The chat is busy or has queued work. It was not closed.')
    }
    const tabs = host.deps.store.getVisibleSessionTabIndex()
    if (tabs.present && tabs.sessionIds.includes(params.sessionId)) {
      throw new Error('The chat stopped, but its sidebar tab could not be closed.')
    }
    return { ok: true as const }
  }
})

export const STRUCTURED_AGENT_SESSION_CLOSE_METHOD = defineLayoutWriteMethod({
  // Close only provider/in-memory state, preserving record/journal for future attachment.
  name: 'agentSession.close',
  permission: 'workspace',
  share: 'not-shared',
  params: OptionsParams,
  handler: async (params, ctx) => {
    requireStructuredCapability(ctx)
    // A bot's thread or run keeps working when its tab closes; it waits in the bot's Activity.
    const keepRunning = runsForBot(ctx.runtime.bots, params.sessionId)
    // Record close before requiring host so even failed closes fence racing creates.
    if (!keepRunning) {
      noteStructuredAgentSessionClose(
        params.sessionId,
        (getStructuredAgentSessionHost()?.deps.store.getConversation(params.sessionId) ?? null) !==
          null
      )
    }
    const host = requireStructuredCleanupHost(ctx)
    // The caller's close: a teammate's in their own Home closes their tab only.
    if (
      !(
        await ctx.runtime.closeChatTabs({
          people: [callerTabPerson(ctx.callerScope)],
          sessionId: params.sessionId
        })
      ).hostList
    ) {
      if (!keepRunning) {
        await host.close(params.sessionId, 'user-close')
      }
      return { ok: true as const }
    }
    const surface = captureStructuredSessionSurface(host, params.sessionId, ctx.runtime)
    try {
      const result = await retireCapturedStructuredSessionSurface(
        host,
        params.sessionId,
        surface,
        ctx.runtime,
        keepRunning
      )
      if (result.error !== undefined) {
        throw result.error
      }
    } finally {
      if (!keepRunning) {
        await host.close(params.sessionId, 'user-close')
      }
    }
    return { ok: true as const }
  }
})
