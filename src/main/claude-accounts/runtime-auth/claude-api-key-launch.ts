import { readFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { overlayEnvironmentVariables } from '../../../shared/shell/launch/environment-overlay'
import { isRecord } from '../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import { parseJsonWithoutByteOrderMark } from '../../../shared/text/byte-order-mark'
import { updateClaudeGlobalConfig } from '../../claude/configuration/claude-folder-trust-file'
import { claudeManagedSettingsFile } from '../../claude/configuration/claude-managed-settings-file'
import { loadWindowsNativeRegistry } from '../../windows/windows-native-registry'
import { claudeStateFileAsync } from '../sign-in/claude-account-folder'
import { readClaudeApiKey } from './claude-api-key'

const FIRST_PARTY_ENV = {
  ANTHROPIC_BASE_URL: 'https://api.anthropic.com',
  ANTHROPIC_AUTH_TOKEN: '',
  ANTHROPIC_CUSTOM_HEADERS: '',
  CLAUDE_CODE_OAUTH_TOKEN: '',
  CLAUDE_CODE_CUSTOM_OAUTH_URL: '',
  CLAUDE_CODE_USE_BEDROCK: '0',
  CLAUDE_CODE_USE_VERTEX: '0',
  CLAUDE_CODE_USE_FOUNDRY: '0'
}

const SETTINGS_CONFLICT =
  'Claude settings override authentication in this workspace. Update those settings before using the Anthropic API key account.'

/** The user's Save explicitly approves this key. Claude's TUI stores only the last 20 characters. */
export async function approveClaudeApiKey(home: string, key: string): Promise<void> {
  const outcome = await updateClaudeGlobalConfig(
    await claudeStateFileAsync(home),
    (config) => {
      const responses = isRecord(config.customApiKeyResponses) ? config.customApiKeyResponses : {}
      const suffix = key.slice(-20)
      const previous = Array.isArray(responses.approved)
        ? responses.approved.find(
            (value): value is string => typeof value === 'string' && value !== suffix
          )
        : undefined
      return {
        kind: 'changed',
        config: {
          ...config,
          hasCompletedOnboarding: true,
          customApiKeyResponses: {
            ...responses,
            approved: previous ? [suffix, previous] : [suffix]
          }
        }
      }
    },
    { createMissing: true }
  )
  if (outcome !== 'updated' && outcome !== 'unchanged') {
    throw new Error('The Anthropic API key could not be approved for Claude.')
  }
}

async function apiKeySettingsPaths(home: string, cwd: string): Promise<string[]> {
  const managed = claudeManagedSettingsFile()
  const dropIns = join(dirname(managed), 'managed-settings.d')
  const entries = await readdir(dropIns).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return []
    }
    throw new Error(SETTINGS_CONFLICT)
  })
  const paths = [
    join(home, 'settings.json'),
    await claudeStateFileAsync(home),
    join(home, 'remote-settings.json'),
    managed,
    ...entries
      .filter((name) => !name.startsWith('.') && name.endsWith('.json'))
      .map((name) => join(dropIns, name))
  ]
  let directory = resolve(cwd)
  for (;;) {
    paths.push(
      join(directory, '.claude', 'settings.json'),
      join(directory, '.claude', 'settings.local.json')
    )
    const parent = dirname(directory)
    if (parent === directory) {
      return [...new Set(paths)]
    }
    directory = parent
  }
}

async function settingsOverrideApiKey(path: string): Promise<boolean> {
  let settings: unknown
  try {
    settings = parseJsonWithoutByteOrderMark(await readFile(path, 'utf8'))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || error instanceof SyntaxError) {
      return false
    }
    throw new Error(SETTINGS_CONFLICT)
  }
  return settingsOverrideAuth(settings)
}

function settingsOverrideAuth(settings: unknown): boolean {
  if (!isRecord(settings)) {
    return false
  }
  if (
    settings.apiKeyHelper ||
    settings.primaryApiKey ||
    settings.forceLoginMethod ||
    settings.forceLoginOrgUUID ||
    settings.forceLoginGatewayUrl ||
    settings.policyHelper
  ) {
    return true
  }
  if (!isRecord(settings.env)) {
    return false
  }
  return Object.entries(settings.env).some(([key, value]) => {
    const name = key.toUpperCase()
    if (name === 'ANTHROPIC_API_KEY') {
      return true
    }
    return (
      Object.hasOwn(FIRST_PARTY_ENV, name) &&
      value !== FIRST_PARTY_ENV[name as keyof typeof FIRST_PARTY_ENV]
    )
  })
}

function windowsPolicyOverridesAuth(): boolean {
  if (process.platform !== 'win32') {
    return false
  }
  try {
    const registry = loadWindowsNativeRegistry()
    return [registry.HK.LM, registry.HK.CU].some((root) => {
      const entries = registry.getRegistryKey(root, 'SOFTWARE\\Policies\\ClaudeCode')
      const value = Object.entries(entries ?? {}).find(
        ([name]) => name.toLowerCase() === 'settings'
      )?.[1]?.value
      return typeof value === 'string' && settingsOverrideAuth(parseJsonWithoutByteOrderMark(value))
    })
  } catch {
    throw new Error(SETTINGS_CONFLICT)
  }
}

/** Decrypt at the private launch boundary, after refusing settings that would override it. */
export async function withClaudeApiKeyLaunchEnv(
  env: Record<string, string>,
  home: string,
  cwd: string,
  customSettings: boolean
): Promise<Record<string, string>> {
  const paths = await apiKeySettingsPaths(home, cwd)
  if (
    customSettings ||
    windowsPolicyOverridesAuth() ||
    (await Promise.all(paths.map(settingsOverrideApiKey))).some(Boolean)
  ) {
    throw new Error(SETTINGS_CONFLICT)
  }
  return overlayEnvironmentVariables(
    env,
    {
      ...FIRST_PARTY_ENV,
      ANTHROPIC_API_KEY: await readClaudeApiKey(home)
    },
    process.platform
  )
}
