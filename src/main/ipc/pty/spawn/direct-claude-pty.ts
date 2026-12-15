import { open, readFile, stat } from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import { resolveClaudeCommandAsync } from '../../../codex-cli/command'
import type { AgentStartupShell } from '../../../../shared/agent-launch/startup/tui-agent-startup-shell'
import { DIRECT_CLAUDE_REFUSAL, parseDirectClaudeArguments } from './direct-claude-command'

const OFFICIAL_NPM_SHIM =
  /^@echo off\s+goto start\s+:find_dp0\s+set dp0=%~dp0\s+exit \/b\s+:start\s+setlocal\s+call :find_dp0\s+"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude\.exe"\s+%\*\s*$/i

export function isNativePosixClaudeHeader(header: Uint8Array): boolean {
  if (header.length < 4) {
    return false
  }
  const magic = Buffer.from(header).readUInt32BE(0)
  return [
    0x7f454c46, 0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca, 0xcafebabf,
    0xbfbafeca
  ].includes(magic)
}

export async function resolveDirectClaudePty(
  command: string,
  shell: AgentStartupShell,
  env: Record<string, string>
): Promise<{ executable: string; argv: string[] }> {
  if (!['win32', 'darwin', 'linux'].includes(process.platform)) {
    throw new Error(DIRECT_CLAUDE_REFUSAL)
  }
  const argv = parseDirectClaudeArguments(command, shell)
  const pathEnv = env.PATH ?? env.Path ?? process.env.PATH ?? process.env.Path ?? null
  const resolved = await resolveClaudeCommandAsync({
    pathEnv,
    homePath: env.HOME ?? env.USERPROFILE ?? process.env.USERPROFILE
  })
  if (process.platform !== 'win32') {
    if (!posix.isAbsolute(resolved) || posix.basename(resolved) !== 'claude') {
      throw new Error(DIRECT_CLAUDE_REFUSAL)
    }
    const info = await stat(resolved)
    if (!info.isFile() || (info.mode & 0o111) === 0) {
      throw new Error(DIRECT_CLAUDE_REFUSAL)
    }
    const file = await open(resolved, 'r')
    try {
      const header = Buffer.alloc(4)
      const { bytesRead } = await file.read(header, 0, 4, 0)
      if (bytesRead !== 4 || !isNativePosixClaudeHeader(header)) {
        throw new Error(DIRECT_CLAUDE_REFUSAL)
      }
    } finally {
      await file.close()
    }
    return { executable: resolved, argv }
  }
  // Git Bash would translate MSYS drive paths before invoking a Windows binary.
  // Refuse ambiguous arguments rather than silently changing their meaning.
  if (shell === 'posix' && argv.some((arg) => /^\/[a-zA-Z](?:\/|$)/.test(arg))) {
    throw new Error(DIRECT_CLAUDE_REFUSAL)
  }
  if (!win32.isAbsolute(resolved)) {
    throw new Error(DIRECT_CLAUDE_REFUSAL)
  }
  let executable = resolved
  if (/\.cmd$/i.test(resolved)) {
    const info = await stat(resolved)
    if (!info.isFile() || info.size > 4096) {
      throw new Error(DIRECT_CLAUDE_REFUSAL)
    }
    const source = await readFile(resolved, 'utf8')
    if (!OFFICIAL_NPM_SHIM.test(source.trim())) {
      throw new Error(DIRECT_CLAUDE_REFUSAL)
    }
    executable = win32.join(
      win32.dirname(resolved),
      'node_modules',
      '@anthropic-ai',
      'claude-code',
      'bin',
      'claude.exe'
    )
  }
  if (!/\.exe$/i.test(executable) || !(await stat(executable)).isFile()) {
    throw new Error(DIRECT_CLAUDE_REFUSAL)
  }
  return { executable, argv }
}
