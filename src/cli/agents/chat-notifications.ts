import type { CommandHandler } from '../dispatch/dispatch'
import { getRequiredStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  isOrcaSessionId,
  parseOrcaSessionAddress
} from '../../shared/agent-session/identity/orca-session-address'

export const CHAT_NOTIFICATION_HANDLERS: Record<string, CommandHandler> = {
  'chat notifications': async ({ flags, client, json }) => {
    const target = getRequiredStringFlag(flags, 'session')
    const mode = getRequiredStringFlag(flags, 'mode')
    const sessionId = parseOrcaSessionAddress(target) ?? (isOrcaSessionId(target) ? target : null)
    if (!sessionId || (mode !== 'mute' && mode !== 'unmute')) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Specify an Orca session id and --mode mute or unmute.'
      )
    }
    if (client.isRemote) {
      throw new RuntimeClientError('invalid_argument', 'Chat notification controls apply to this Orca host only.')
    }
    const result = await client.call<{ sessionId: string; muted: boolean }>(
      'agentSession.setNotificationMute',
      { sessionId, muted: mode === 'mute' }
    )
    printResult(result, json, (value) => `Chat notifications ${value.muted ? 'muted' : 'unmuted'}.`)
  }
}
