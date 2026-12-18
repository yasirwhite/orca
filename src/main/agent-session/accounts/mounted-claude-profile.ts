import { mkdir, writeFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'

export async function prepareMountedClaudeProfile(
  configHome: string,
  kind: 'claude-subscription' | 'claude-api-key',
  sourceDirectory: string
): Promise<void> {
  const apiKey = kind === 'claude-api-key'
  const storage = apiKey ? join(configHome, 'secure-storage') : sourceDirectory
  if (apiKey) {
    await mkdir(storage, { mode: 0o700 })
  }
  const settings = {
    env: { CLAUDE_SECURESTORAGE_CONFIG_DIR: storage },
    ...(apiKey
      ? {
          apiKeyHelper: `exec /usr/bin/cat -- ${quotePosixShell(posix.join(sourceDirectory, 'key'))}`
        }
      : {})
  }
  await writeFile(join(configHome, 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`, {
    flag: 'wx',
    mode: 0o600
  })
}
