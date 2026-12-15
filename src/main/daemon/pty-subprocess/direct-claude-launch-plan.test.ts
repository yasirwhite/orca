import { describe, expect, it } from 'vitest'
import { createPtyShellLaunchPlan } from './shell-launch-plan'

describe('direct Claude PTY launch', () => {
  it.runIf(process.platform === 'win32')('executes the exact argv with no shell fallback', () => {
    const directProcess = {
      executable: 'C:\\safe\\claude.exe',
      argv: ['--plugin-dir', 'C:\\plugin path', '--dangerously-skip-permissions']
    }
    const plan = createPtyShellLaunchPlan(
      {
        sessionId: 'direct-test',
        cols: 80,
        rows: 24,
        cwd: 'D:\\work',
        launchAgent: 'claude',
        directProcess
      },
      {}
    )
    expect(plan.shellPath).toBe(directProcess.executable)
    expect(plan.shellArgs).toEqual(directProcess.argv)
    expect(plan.startupCommandDeliveredInShellArgs).toBe(true)
    expect(plan.windowsFallbackAttempts).toEqual([])
    expect(plan.startupAgentRecognition).toEqual({ agent: 'claude', processName: 'claude' })
    const headless = createPtyShellLaunchPlan(
      {
        sessionId: 'headless-test',
        cols: 80,
        rows: 24,
        cwd: 'D:\\work',
        launchAgent: 'claude',
        directProcess: { ...directProcess, argv: ['-p', 'hello'] }
      },
      {}
    )
    expect(headless.startupAgentRecognition).toBeNull()
  })

  it.runIf(process.platform === 'win32')('finalizes the direct process environment', () => {
    const env: Record<string, string> = {
      ANTHROPIC_API_KEY: 'synthetic-test-key',
      ORCA_AGENT_HOOK_NODE: 'untrusted-override'
    }
    createPtyShellLaunchPlan(
      {
        sessionId: 'direct-env-test',
        cols: 80,
        rows: 24,
        cwd: 'D:\\work',
        launchAgent: 'claude',
        directProcess: { executable: 'C:\\safe\\claude.exe', argv: [] },
        env: { ANTHROPIC_API_KEY: 'synthetic-test-key' }
      },
      env
    )
    expect(env.ANTHROPIC_API_KEY).toBe('synthetic-test-key')
    expect(env.ORCA_AGENT_HOOK_NODE).toBe(process.execPath)
  })
})
