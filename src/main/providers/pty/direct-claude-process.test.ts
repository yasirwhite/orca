import { describe, expect, it } from 'vitest'
import { assertDirectClaudeProcess } from './direct-claude-process'
import {
  assertDirectClaudeProcessCapability,
  assertDirectClaudeProcessProtocol
} from '../../daemon/protocol/daemon-protocol-version'

describe('credential-bearing direct Claude launches', () => {
  it('rejects shell scripts, other agents, mixed commands, and unnegotiated owners', () => {
    const direct = { executable: 'C:\\test\\claude.exe', argv: ['--plugin-dir', 'C:\\test path'] }
    expect(() => assertDirectClaudeProcess(direct, 'claude', 'win32')).not.toThrow()
    expect(() =>
      assertDirectClaudeProcess(
        { ...direct, executable: 'C:\\test\\claude.cmd' },
        'claude',
        'win32'
      )
    ).toThrow()
    expect(() => assertDirectClaudeProcess(direct, 'codex', 'win32')).toThrow()
    expect(() => assertDirectClaudeProcess(direct, 'claude', 'win32', 'other command')).toThrow()
    expect(() => assertDirectClaudeProcess(direct, 'claude', 'linux')).toThrow()
    for (const platform of ['linux', 'darwin'] as const) {
      expect(() =>
        assertDirectClaudeProcess({ executable: '/home/user/.local/bin/claude', argv: [] }, 'claude', platform)
      ).not.toThrow()
      expect(() =>
        assertDirectClaudeProcess({ executable: '/bin/sh', argv: [] }, 'claude', platform)
      ).toThrow()
      expect(() =>
        assertDirectClaudeProcess({ executable: 'claude', argv: [] }, 'claude', platform)
      ).toThrow()
    }
    expect(() => assertDirectClaudeProcessProtocol(74, direct)).toThrow()
    expect(() => assertDirectClaudeProcessProtocol(75, direct)).not.toThrow()
    expect(() => assertDirectClaudeProcessProtocol(74, undefined)).not.toThrow()
    expect(() => assertDirectClaudeProcessCapability(direct, undefined)).toThrow()
    expect(() => assertDirectClaudeProcessCapability(direct, true)).not.toThrow()
    expect(() => assertDirectClaudeProcessCapability(undefined, undefined)).not.toThrow()
  })
})
