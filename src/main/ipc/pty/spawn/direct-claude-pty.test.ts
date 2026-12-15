import { describe, expect, it } from 'vitest'
import { parseDirectClaudeArguments } from './direct-claude-command'

describe('API key direct Claude PTY command', () => {
  it('preserves quoted Windows paths and options without a shell', () => {
    expect(
      parseDirectClaudeArguments(
        "& 'claude' --plugin-dir 'C:\\Program Files\\Orca' --dangerously-skip-permissions",
        'powershell'
      )
    ).toEqual(['--plugin-dir', 'C:\\Program Files\\Orca', '--dangerously-skip-permissions'])
    expect(
      parseDirectClaudeArguments('claude --plugin-dir "C:\\Program Files\\Orca"', 'cmd')
    ).toEqual(['--plugin-dir', 'C:\\Program Files\\Orca'])
    expect(
      parseDirectClaudeArguments("claude --plugin-dir 'C:\\Program Files\\Orca'", 'posix')
    ).toEqual(['--plugin-dir', 'C:\\Program Files\\Orca'])
    expect(parseDirectClaudeArguments("claude --plugin-dir '/opt/Orca Hooks'", 'posix')).toEqual([
      '--plugin-dir',
      '/opt/Orca Hooks'
    ])
  })

  it.each([
    ['other --help', 'cmd'],
    ['claude & other', 'cmd'],
    ['claude %HOME%', 'cmd'],
    ['claude $(other)', 'powershell'],
    ['claude *.json', 'posix'],
    ['claude; other', 'posix'],
    ['claude ~/secret', 'posix']
  ] as const)('refuses untrusted command or shell: %s', (command, shell) => {
    expect(() => parseDirectClaudeArguments(command, shell)).toThrow(/direct Claude executable/)
  })
})
