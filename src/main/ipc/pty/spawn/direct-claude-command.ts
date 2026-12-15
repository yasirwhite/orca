import {
  tokenizeStartupCommand,
  type AgentStartupShell
} from '../../../../shared/agent-launch/startup/tui-agent-startup-shell'

export const DIRECT_CLAUDE_REFUSAL =
  'The selected Anthropic API key account requires a direct Claude executable. Use the standard Claude installation and simple arguments, or select a subscription account.'

export function parseDirectClaudeArguments(command: string, shell: AgentStartupShell): string[] {
  // Shell expansion or control syntax is not a faithful executable argument.
  if (/[\r\n\0%$`!]/.test(command)) {
    throw new Error(DIRECT_CLAUDE_REFUSAL)
  }
  const bare = shell === 'powershell' ? command.replace(/^\s*&\s+/, '') : command
  const parsed = tokenizeStartupCommand(bare, shell)
  if (
    !parsed.ok ||
    !parsed.tokens.length ||
    parsed.spans.some((span) => span.divergesFromShell || span.unquotedShellSyntax) ||
    parsed.tokens.some((token) => token.startsWith('~'))
  ) {
    throw new Error(DIRECT_CLAUDE_REFUSAL)
  }
  const name = parsed.tokens[0].toLowerCase()
  if (name !== 'claude' && name !== 'claude.exe' && name !== 'claude.cmd') {
    throw new Error(DIRECT_CLAUDE_REFUSAL)
  }
  return parsed.tokens.slice(1)
}
