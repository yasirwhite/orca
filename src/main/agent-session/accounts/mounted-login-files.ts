import { lstat, realpath, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import type { MountedAccount } from './mounted-accounts'

export const MOUNTED_LOGIN_FILESYSTEM_UNAVAILABLE = 'The shared login filesystem is unavailable.'
export const MOUNTED_LOGIN_UNAVAILABLE = 'The mounted login file is unavailable.'

export async function directory(path: string): Promise<void> {
  if (!(await lstat(path)).isDirectory() || (await realpath(path)) !== path) {
    throw new Error('Mounted accounts require ordinary directories at their exact paths.')
  }
}

export async function requireMount(mount: string): Promise<void> {
  try {
    await directory(mount)
    if ((await statfs(mount)).type === 0x65735546) {
      return
    }
  } catch {
    // The underlying path and filesystem error stay out of chat diagnostics.
  }
  throw new Error(MOUNTED_LOGIN_FILESYSTEM_UNAVAILABLE)
}

export async function credentialPath(
  entry: Pick<MountedAccount, 'kind' | 'folder'>
): Promise<string> {
  const filename =
    entry.kind === 'codex'
      ? 'auth.json'
      : entry.kind === 'claude-api-key'
        ? 'key'
        : '.credentials.json'
  const source = join(entry.folder, filename)
  try {
    await directory(entry.folder)
    if ((await lstat(source)).isFile()) {
      return source
    }
  } catch {
    // A disconnected mount can lose both its directory and the selected login file.
  }
  throw new Error(MOUNTED_LOGIN_UNAVAILABLE)
}
