import { posix, win32 } from 'node:path'
import { recognizeAgentProcess } from '../../../shared/agent-status/process/agent-process-recognition'
import { filterHeadlessOneShotAgentCommand } from '../../../shared/agent-status/process/agent-headless-command'

export type DirectClaudeProcess = { executable: string; argv: string[] }

export function recognizeDirectClaudeProcess(direct: DirectClaudeProcess) {
  return filterHeadlessOneShotAgentCommand(recognizeAgentProcess(direct.executable), [
    direct.executable,
    ...direct.argv
  ])
}

/** Direct credential-bearing launches must use a native Claude executable. */
export function assertDirectClaudeProcess(
  value: unknown,
  agent: unknown,
  platform: NodeJS.Platform,
  command?: string
): asserts value is DirectClaudeProcess {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid direct Claude terminal launch.')
  }
  const direct = value as Partial<DirectClaudeProcess>
  if (
    !['win32', 'darwin', 'linux'].includes(platform) ||
    agent !== 'claude' ||
    command !== undefined ||
    typeof direct.executable !== 'string' ||
    !(platform === 'win32'
      ? win32.isAbsolute(direct.executable) && /\.exe$/i.test(direct.executable)
      : posix.isAbsolute(direct.executable) && posix.basename(direct.executable) === 'claude') ||
    direct.executable.includes('\0') ||
    !Array.isArray(direct.argv) ||
    direct.argv.length > 512 ||
    direct.argv.some((arg) => typeof arg !== 'string' || arg.includes('\0') || arg.length > 32767)
  ) {
    throw new Error('Unsupported direct Claude terminal launch.')
  }
}
