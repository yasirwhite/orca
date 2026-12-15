import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deleteEnvKeys } from '../../../shared/runtime/install-sibling-require'
import { withCliRuntimeOnPathAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { resolveCodexCommandAsync } from '../../codex-cli/command'
import { getSpawnArgsForWindows } from '../../../shared/shell/launch/windows-batch-spawn'
import {
  applyCodexApiKeyHomeConfig,
  isCodexApiKeyHome
} from '../../codex/configuration/homes/codex-api-key-home'
import { openCodexAppServerConnection } from '../../codex/app-server/codex-app-server-connection'
import { readCodexConfiguredLaunchDefaults } from '../../codex/structured/launch/codex-configured-launch-defaults'

const TIMEOUT_MS = 45_000
const credentialStoreOverride = "cli_auth_credentials_store='keyring'"
const keyEnvironmentVariables = ['CODEX_API_KEY', 'OPENAI_API_KEY', 'CHATGPT_ACCESS_TOKEN']

export function normalizeCodexApiKey(input: unknown): string {
  const key = typeof input === 'string' ? input.trim() : ''
  if (key.length > 1024 || key.startsWith('sk-ant-') || !/^sk-[A-Za-z0-9_-]{20,}$/.test(key)) {
    throw new Error('Enter an OpenAI API key.')
  }
  return key
}

// The managed home pins keyring storage. Send the key only on stdin, never in argv or a file.
export async function runCodexApiKeyLogin(home: string, apiKey?: string): Promise<void> {
  const config = await readFile(join(home, 'config.toml'), 'utf8')
  if (!isCodexApiKeyHome(home) || config !== applyCodexApiKeyHomeConfig(config, home)) {
    throw new Error('Could not enforce secure storage for this Codex account.')
  }
  const baseEnv: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: home }
  deleteEnvKeys(baseEnv, keyEnvironmentVariables)
  const command = await resolveCodexCommandAsync({ pathEnv: baseEnv.PATH ?? baseEnv.Path })
  const env = await withCliRuntimeOnPathAsync(command, baseEnv)
  if (apiKey !== undefined) {
    // Managed configuration can override the home and CLI values. Probe before giving Codex a key.
    const probe = getSpawnArgsForWindows(command, [
      '-c',
      credentialStoreOverride,
      'app-server',
      '--listen',
      'stdio://'
    ])
    const connection = await openCodexAppServerConnection({
      command: probe.spawnCmd,
      args: probe.spawnArgs,
      cwd: home,
      env: Object.fromEntries(
        Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)
      ),
      envToDelete: keyEnvironmentVariables
    })
    try {
      const config = await readCodexConfiguredLaunchDefaults(connection, undefined, home)
      if (config?.authCredentialStore !== 'keyring') {
        throw new Error('Codex could not confirm that it will store the key securely.')
      }
    } finally {
      await connection.close()
    }
  }
  const { spawnCmd, spawnArgs } = getSpawnArgsForWindows(command, [
    '-c',
    credentialStoreOverride,
    ...(apiKey === undefined ? ['logout'] : ['login', '--with-api-key'])
  ])
  const failure =
    apiKey === undefined
      ? 'Codex could not remove the API key from secure storage.'
      : 'Codex could not save the API key. Check that the CLI and operating system credential store are available.'

  await new Promise<void>((resolve, reject) => {
    const child = spawn(spawnCmd, spawnArgs, {
      env,
      cwd: home,
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: TIMEOUT_MS
    })
    child.on('error', () => reject(new Error(failure)))
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(failure))))
    child.stdin.on('error', () => {})
    child.stdin.end(apiKey === undefined ? undefined : `${apiKey}\n`)
  })
}
