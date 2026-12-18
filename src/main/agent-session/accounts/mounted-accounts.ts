import type { Stats } from 'node:fs'
import {
  link,
  lstat,
  mkdir,
  readFile,
  readlink,
  readdir,
  realpath,
  rm,
  statfs,
  symlink,
  writeFile
} from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { MOUNTED_ACCOUNT_KINDS } from '../../../shared/rpc-contract/accounts/accounts-params'
import { prepareMountedClaudeProfile } from './mounted-claude-profile'

export type MountedAccountKind = (typeof MOUNTED_ACCOUNT_KINDS)[number]
type Provider = 'claude' | 'codex'
type Registry = { root: string; mount: string; accounts: string }

export type MountedAccount = {
  id: string
  kind: MountedAccountKind
  provider: Provider
  folder: string
  configHome: string
}

const validId = /^[a-z0-9][a-z0-9-]{0,63}$/
const validHome = /^home(?:-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})?$/
const fuseMagic = 0x65735546
const pendingBySlot = new Map<string, Promise<unknown>>()

function registry(): Registry | null {
  const root = process.env.ORCA_MOUNTED_ACCOUNTS_DIR
  if (!root || process.platform !== 'linux') {
    return null
  }
  const mount = process.env.ORCA_MOUNTED_LOGINS_DIR ?? join(homedir(), 'logins')
  if (!isAbsolute(root) || !isAbsolute(mount)) {
    throw new Error('Mounted account and login roots must be absolute paths.')
  }
  const localRoot = resolve(root)
  const mountRoot = resolve(mount)
  if (within(localRoot, mountRoot) || within(mountRoot, localRoot)) {
    throw new Error('Mounted account data must be outside the login mount.')
  }
  return {
    root: localRoot,
    mount: mountRoot,
    accounts: join(localRoot, 'accounts')
  }
}

function within(candidate: string, parent: string): boolean {
  const suffix = relative(parent, candidate)
  return suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
}

function requireRegistry(): Registry {
  const config = registry()
  if (!config) {
    throw new Error('Mounted accounts are disabled on this host.')
  }
  return config
}

async function inAccountSlot<T>(
  config: Registry,
  id: string,
  operation: (slot: string) => Promise<T>
): Promise<T> {
  const slot = join(config.accounts, id)
  const previous = pendingBySlot.get(slot)
  const run = (): Promise<T> => operation(slot)
  const pending = previous ? previous.then(run, run) : run()
  pendingBySlot.set(slot, pending)
  try {
    return await pending
  } finally {
    if (pendingBySlot.get(slot) === pending) {
      pendingBySlot.delete(slot)
    }
  }
}

async function statIfPresent(path: string): Promise<Stats | null> {
  try {
    return await lstat(path)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

async function directory(path: string): Promise<void> {
  if (!(await lstat(path)).isDirectory() || (await realpath(path)) !== path) {
    throw new Error('Mounted accounts require ordinary directories at their exact paths.')
  }
}

async function initialize(config: Registry): Promise<void> {
  await mkdir(config.root, { recursive: true, mode: 0o700 })
  await directory(config.root)
  await mkdir(config.accounts, { recursive: true, mode: 0o700 })
  await directory(config.accounts)
}

function account(
  config: Registry,
  id: string,
  kind: MountedAccountKind,
  home: string
): MountedAccount {
  return {
    id,
    kind,
    provider: kind === 'codex' ? 'codex' : 'claude',
    folder: join(config.mount, id),
    configHome: join(config.accounts, id, home)
  }
}

async function readAccount(
  config: Registry,
  id: string,
  slot: string
): Promise<MountedAccount | null> {
  const record = join(slot, 'account.json')
  const stat = await statIfPresent(record)
  if (!stat) {
    return null
  }
  await directory(config.accounts)
  await directory(slot)
  if (!stat.isFile()) {
    throw new Error('Invalid mounted account record.')
  }
  const value: unknown = JSON.parse(await readFile(record, 'utf8'))
  if (typeof value !== 'object' || value === null || !('kind' in value)) {
    throw new Error('Invalid mounted account kind or profile.')
  }
  const kind = MOUNTED_ACCOUNT_KINDS.find((candidate) => candidate === value.kind)
  const leaf = 'home' in value ? value.home : 'home'
  if (!kind || typeof leaf !== 'string' || !validHome.test(leaf)) {
    throw new Error('Invalid mounted account kind or profile.')
  }
  return account(config, id, kind, leaf)
}

async function requireMount(config: Registry): Promise<void> {
  await directory(config.mount)
  if ((await statfs(config.mount)).type !== fuseMagic) {
    throw new Error('The shared login filesystem is unavailable.')
  }
}

async function credentialPath(entry: MountedAccount): Promise<string> {
  const filename =
    entry.kind === 'codex'
      ? 'auth.json'
      : entry.kind === 'claude-api-key'
        ? 'key'
        : '.credentials.json'
  await directory(entry.folder)
  const source = join(entry.folder, filename)
  if (!(await lstat(source)).isFile()) {
    throw new Error('The mounted credential path must be a regular file.')
  }
  return source
}

export async function registerMountedAccount(
  id: string,
  kind: MountedAccountKind
): Promise<MountedAccount> {
  const config = requireRegistry()
  if (!validId.test(id) || !MOUNTED_ACCOUNT_KINDS.includes(kind)) {
    throw new Error('Use a valid mounted folder name and account kind.')
  }
  return inAccountSlot(config, id, async (slot) => {
    await requireMount(config)
    const home = `home-${randomUUID()}`
    const entry = account(config, id, kind, home)
    const source = await credentialPath(entry)
    await initialize(config)
    await mkdir(slot, { recursive: true, mode: 0o700 })
    await directory(slot)
    const record = join(slot, 'account.json')
    if (await statIfPresent(record)) {
      throw new Error('The mounted account is already registered.')
    }
    // A retired chat can recreate its old private directory. Only the record registers an account.
    const draft = join(slot, `${home}.json`)
    await mkdir(entry.configHome, { mode: 0o700 })
    try {
      await (kind === 'codex'
        ? symlink(source, join(entry.configHome, 'auth.json'))
        : prepareMountedClaudeProfile(entry.configHome, kind, entry.folder))
      await writeFile(draft, `${JSON.stringify({ kind, home })}\n`, { mode: 0o600, flag: 'wx' })
      await link(draft, record)
      return entry
    } catch (error) {
      await rm(entry.configHome, { recursive: true, force: true })
      throw error
    } finally {
      // Publishing the link commits the record even if draft cleanup fails.
      await rm(draft, { force: true }).catch(() => undefined)
    }
  })
}

export async function listMountedAccounts(): Promise<MountedAccount[]> {
  const config = requireRegistry()
  if (!(await statIfPresent(config.accounts))) {
    return []
  }
  await directory(config.accounts)
  const entries = await readdir(config.accounts, { withFileTypes: true })
  const accounts = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && validId.test(entry.name))
      .map(({ name }) => inAccountSlot(config, name, (slot) => readAccount(config, name, slot)))
  )
  return accounts.filter((entry) => entry !== null).sort((a, b) => a.id.localeCompare(b.id))
}

export async function removeMountedAccount(id: string): Promise<void> {
  const config = requireRegistry()
  if (!validId.test(id)) {
    throw new Error('Use a mounted folder name containing lowercase letters, digits, or hyphens.')
  }
  await inAccountSlot(config, id, async (slot) => {
    if (!(await readAccount(config, id, slot))) {
      throw new Error('The requested mounted account is not registered.')
    }
    // Recursive removal unlinks the private home symlink.
    await rm(slot, { recursive: true })
  })
}

export function isMountedAccountHome(home: string): boolean {
  const config = registry()
  if (!config) {
    return false
  }
  const [id, leaf, extra] = relative(config.accounts, resolve(home)).split(sep)
  return validId.test(id) && validHome.test(leaf) && extra === undefined
}

export async function mountedAccountById(id: string, provider: Provider): Promise<MountedAccount> {
  const config = requireRegistry()
  if (!validId.test(id)) {
    throw new Error('The requested mounted account is not registered.')
  }
  return inAccountSlot(config, id, async (slot) => {
    const entry = await readAccount(config, id, slot)
    if (!entry) {
      throw new Error('The requested mounted account is not registered.')
    }
    if (entry.provider !== provider) {
      throw new Error(`The requested mounted account uses ${entry.provider}.`)
    }
    await directory(entry.configHome)
    await requireMount(config)
    const source = await credentialPath(entry)
    if (provider === 'codex') {
      const authLink = join(entry.configHome, 'auth.json')
      if (!(await lstat(authLink)).isSymbolicLink() || (await readlink(authLink)) !== source) {
        throw new Error('Mounted Codex authentication requires the original file link.')
      }
    }
    return entry
  })
}

export async function mountedAccountForHome(
  home: string,
  provider: Provider
): Promise<MountedAccount | null> {
  if (!isMountedAccountHome(home)) {
    return null
  }
  const id = relative(requireRegistry().accounts, resolve(home)).split(sep)[0]
  const entry = await mountedAccountById(id, provider)
  if (entry.configHome !== resolve(home)) {
    throw new Error('The mounted account for this chat was removed and re-registered.')
  }
  return entry
}
