import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const CHAT_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['chat', 'notifications'],
    summary: 'Mute or unmute notifications for a specific chat',
    usage: 'orca chat notifications --session <id> --mode <mute|unmute> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session', 'mode'],
    notes: [
      'Use the exact session id from orca agent list. Mute suppresses desktop and phone alerts for that chat without stopping it or clearing its unread indicator.'
    ],
    examples: ['orca chat notifications --session <sessionId> --mode mute']
  },
  {
    path: ['chat', 'close'],
    summary: 'Close an idle chat from the sidebar and keep its history',
    usage: 'orca chat close --session <id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session'],
    notes: ['Use an exact chat session ID from orca agent list. Busy chats and chats with queued messages are left open.'],
    examples: ['orca chat close --session <sessionId> --json']
  },
  {
    path: ['chat', 'rename'],
    summary: 'Rename a chat tab',
    usage: 'orca chat rename [--session <id>] --name <text> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'session', 'name'],
    notes: [
      '--session takes the chat session id `orca agent launch` prints. Run inside a chat, it defaults to that chat; with --environment it is required.',
      'The name shows in the tab, the sidebar, Session History and on paired phones, the same as renaming the tab by hand.'
    ],
    examples: [
      'orca chat rename --name "Migrate auth to OAuth"',
      'orca chat rename --session <sessionId> --name "Release notes" --json'
    ]
  }
]
