import { link, mkdir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { activeProviderContext } from '../../../../shared/agent-session/conversation-context/agent-session-provider-context'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { lstatIfPresent } from '../../../filesystem/merged-directory-link'
import { resolveSessionFilePath } from '../../session-file-resolver'

function inside(root: string, path: string): boolean {
  const rest = relative(root, path)
  return !!rest && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)
}

async function ensureLocalDirectory(root: string, leaf: string): Promise<void> {
  let current = root
  for (const part of relative(root, leaf).split(sep)) {
    current = join(current, part)
    await mkdir(current, { recursive: true, mode: 0o700 })
    if ((await realpath(current)) !== current) {
      throw new Error('The destination account history contains a directory link.')
    }
  }
}

/** The two private homes are siblings on the box. A hard link is independent of the old
 * name, so retiring its account cannot remove the destination's transcript. */
export async function keepMountedAccountNativeHistory(input: {
  record: AgentSessionRecord
  records: AgentSessionRecord[]
  provider: 'claude' | 'codex'
  sourceHome: string
  destinationHome: string
}): Promise<boolean> {
  const { record, provider, sourceHome, destinationHome } = input
  const head = activeProviderContext(record).head?.handle
  if (!head) {
    return false
  }
  if (
    input.records.some(
      (other) =>
        other.sessionId !== record.sessionId &&
        other.provider === provider &&
        activeProviderContext(other).head?.handle.nativeId === head.nativeId
    )
  ) {
    return false
  }
  const directory = provider === 'claude' ? 'projects' : 'sessions'
  const sourceRoot = join(sourceHome, directory)
  const source = await resolveSessionFilePath(provider, head.nativeId, {
    ...(provider === 'claude'
      ? { claudeProjectsDir: sourceRoot, cwd: record.launchDirectory }
      : { codexSessionsDirs: [sourceRoot], includeCompressedCodex: true }),
    strictErrors: true,
    hostOnly: true
  })
  if (!source) {
    return false
  }
  const sourceStat = await lstatIfPresent(source)
  if (!sourceStat?.isFile() || !inside(sourceRoot, source) || (await realpath(source)) !== source) {
    throw new Error('The chat transcript is outside its private account history.')
  }
  const destination = join(destinationHome, directory, relative(sourceRoot, source))
  await ensureLocalDirectory(destinationHome, dirname(destination))
  try {
    await link(source, destination)
  } catch (error) {
    const existing = await lstatIfPresent(destination)
    if (!existing?.isFile() || existing.dev !== sourceStat.dev || existing.ino !== sourceStat.ino) {
      throw new Error(
        'Could not preserve this chat’s native transcript in the destination account.',
        {
          cause: error
        }
      )
    }
  }
  return true
}
