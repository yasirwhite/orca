import { describe, expect, it, vi } from 'vitest'
import { spawnShellWithFallback } from './local-pty-executable-spawn'

describe('direct process failure isolation', () => {
  it('never falls back to an interactive shell with the child environment', () => {
    const attempted: string[] = []
    const ptySpawn = vi.fn((file: string) => {
      attempted.push(file)
      throw new Error('synthetic spawn failure')
    })
    expect(() =>
      spawnShellWithFallback({
        shellPath: process.platform === 'win32' ? 'C:\\orca-test\\claude.exe' : '/missing-claude',
        shellArgs: [],
        cols: 80,
        rows: 24,
        cwd: process.cwd(),
        env: { ANTHROPIC_API_KEY: 'synthetic' },
        directProcess: true,
        windowsFallbackAttempts: [
          {
            shellPath: 'C:\\orca-test\\claude.exe',
            shellArgs: [],
            effectiveCwd: 'C:\\',
            validationCwd: 'C:\\',
            startupCommandDeliveredInShellArgs: true
          },
          {
            shellPath: 'cmd.exe',
            shellArgs: ['/K'],
            effectiveCwd: 'C:\\',
            validationCwd: 'C:\\',
            startupCommandDeliveredInShellArgs: false
          }
        ],
        ptySpawn: ptySpawn as never
      })
    ).toThrow(/Failed to start direct process/)
    expect(attempted).not.toContain('cmd.exe')
    expect(attempted.every((file) => file.endsWith('claude.exe'))).toBe(true)
  })
})
