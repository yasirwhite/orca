import { computeAgentSessionPayloadFingerprint } from '../../../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import type { AgentSessionMutationEnvelope } from '../../../../../../shared/agent-session/agent-session-wire'
import type {
  StructuredAgentSessionResumeSource,
  StructuredAgentSessionFirstMessage
} from '../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'

/** New creates keep the immutable client intent in the ledger; legacy creates keep attach identity. */
export function structuredAgentSessionCreateIntentFingerprint(params: {
  envelope: AgentSessionMutationEnvelope
  worktree: string
  agent: string
  forkFrom?: { sessionId: string; throughItemId: string }
  resumeFrom?: StructuredAgentSessionResumeSource
  tabId?: string
  firstMessage?: StructuredAgentSessionFirstMessage
  optionsMode?: 'replace-model-selection'
  options?: Readonly<Record<string, string>>
  userConversationName?: string
  mountedAccountHome?: string
}): string {
  return computeAgentSessionPayloadFingerprint({
    method: 'agentSession.create',
    sessionId: params.envelope.sessionId,
    fields: {
      worktree: params.worktree,
      agent: params.agent,
      resumeFrom: params.resumeFrom,
      forkFrom: params.forkFrom,
      tabId: params.tabId,
      firstMessage: params.firstMessage,
      optionsMode: params.optionsMode,
      options: params.options,
      userConversationName: params.userConversationName,
      ...(params.mountedAccountHome ? { mountedAccountHome: params.mountedAccountHome } : {})
    }
  })
}

/** An at-rest create's ledger row is keyed by its intent, as a client's create is. */
export function structuredAgentSessionCreateEnvelope(
  args: Parameters<typeof structuredAgentSessionCreateIntentFingerprint>[0] & { atRest?: true },
  mountedAccountHome?: string
): AgentSessionMutationEnvelope {
  if (!args.atRest) {
    return args.envelope
  }
  return {
    ...args.envelope,
    payloadFingerprint: structuredAgentSessionCreateIntentFingerprint({
      ...args,
      ...(mountedAccountHome ? { mountedAccountHome } : {})
    })
  }
}
