import { defineMethod } from '../../../core'
import { requireRenameStructuredHost } from '../creation/structured-agent-session-gate'
import { SessionNotificationMuteParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-notification-mute-params'
import { getDefaultNotificationSettings } from '../../../../../../shared/notifications/notification-settings-defaults'

export const STRUCTURED_AGENT_SESSION_NOTIFICATION_METHODS = [
  defineMethod({
    name: 'agentSession.setNotificationMute',
    permission: 'workspace',
    share: 'not-shared',
    params: SessionNotificationMuteParams,
    handler: async ({ sessionId, muted }, ctx): Promise<{ sessionId: string; muted: boolean }> => {
      const host = await requireRenameStructuredHost(ctx, sessionId)
      if (!host.deps.store.getConversation(sessionId)) {
        throw new Error('agent_session_identity_required')
      }
      const store = ctx.runtime.requireStore()
      const settings = store.getSettings()
      const notifications = settings.notifications ?? getDefaultNotificationSettings()
      const sessions = new Set(notifications.mutedAgentSessionIds ?? [])
      if (muted) {
        sessions.add(sessionId)
      } else {
        sessions.delete(sessionId)
      }
      if (!store.updateSettings) {
        throw new Error('Notification settings cannot be updated on this host.')
      }
      store.updateSettings(
        { notifications: { ...notifications, mutedAgentSessionIds: [...sessions] } },
        { notifyListeners: true }
      )
      return { sessionId, muted }
    }
  })
]
