import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isOrcaSessionId } from '../../agent-session/identity/orca-session-address'

export const SessionNotificationMuteParams = lazyZodSchema(() =>
  z.strictObject({
    sessionId: z.string().refine(isOrcaSessionId),
    muted: z.boolean()
  })
)
