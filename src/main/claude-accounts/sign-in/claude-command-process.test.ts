import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { spawnProcess, resolveClaudeCommand } = vi.hoisted(() => ({
  spawnProcess: vi.fn(),
  resolveClaudeCommand: vi.fn()
}))

vi.mock('@orca/process-host', () => ({ spawnProcess }))
vi.mock('../../codex-cli/command', () => ({ resolveClaudeCommand }))
vi.mock('../../providers/shell-launch/windows/windows-interactive-login-spawn', () => ({
  buildWindowsHostInteractiveLoginSpawn: () => ({
    command: 'cmd.exe',
    args: [],
    stdio: 'ignore',
    windowsHide: true,
    cleanup: async () => {},
    getTerminationPid: () => null,
    waitForTerminationPid: async () => null,
    readExitCode: async () => 1
  })
}))

import { runClaudeCommandProcess } from './claude-command-process'

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!

function runWindowsLogin(resolvedCommand: string): Promise<string> {
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  resolveClaudeCommand.mockReturnValue(resolvedCommand)
  const child = new EventEmitter()
  spawnProcess.mockReturnValue(child)
  const login = runClaudeCommandProcess(
    ['auth', 'login'],
    { windowsPath: 'C:\\config', linuxPath: null, wslDistro: null },
    60_000
  )
  child.emit('exit', 0)
  return login
}

describe('runClaudeCommandProcess Windows interactive login', () => {
  afterEach(() => {
    Object.defineProperty(process, 'platform', platform)
  })

  it('reports a missing CLI when no install was resolved', async () => {
    await expect(runWindowsLogin('claude')).rejects.toThrow('Claude Code CLI not found.')
  })

  it('reports the exit code when a resolved install fails', async () => {
    await expect(runWindowsLogin('C:\\Tools\\claude.exe')).rejects.toThrow(
      'Claude command exited with code 1.'
    )
  })

  it('uses a real input stream for a Windows sign-in with an app code prompt', async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
    resolveClaudeCommand.mockReturnValue('C:\\Tools\\claude.exe')
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough()
    })
    spawnProcess.mockReturnValue(child)
    const received = vi.fn()
    child.stdin.on('data', (data) => received(data.toString()))
    const login = runClaudeCommandProcess(
      ['auth', 'login', '--claudeai'],
      { windowsPath: 'C:\\config', linuxPath: null, wslDistro: null },
      60_000,
      { keepStdinOpen: true, onStdin: (send) => send('fixture-code#fixture-state\n') }
    )
    expect(spawnProcess).toHaveBeenLastCalledWith(
      expect.objectContaining({ stdio: ['pipe', 'pipe', 'pipe'] })
    )
    expect(received).toHaveBeenCalledExactlyOnceWith('fixture-code#fixture-state\n')
    child.emit('close', 0)
    await expect(login).resolves.toBe('')
  })
})
