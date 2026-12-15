import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { CODEX_API_KEY_HOME_MARKER } from './codex-api-key-home'
import { applyMeasuredRuntimeOwnedConfig } from '../settings/codex-config-runtime-owned-values'

test('API-key homes keep private keyring auth when normal settings are mirrored', () => {
  const root = mkdtempSync(join(tmpdir(), 'orca-codex-keyring-config-'))
  const apiHome = join(root, 'api')
  const subscriptionHome = join(root, 'subscription')
  mkdirSync(apiHome)
  mkdirSync(subscriptionHome)
  writeFileSync(join(apiHome, CODEX_API_KEY_HOME_MARKER), '')

  const canonical = [
    'cli_auth_credentials_store = "file"',
    'model_provider = "custom"',
    'openai_base_url = "https://example.invalid"',
    'forced_login_method = "chatgpt"',
    '',
    '[tui]',
    'theme = "dark"',
    ''
  ].join('\n')
  try {
    const apiOwned = applyMeasuredRuntimeOwnedConfig(canonical, apiHome, null, false)
    expect(apiOwned).toEqual(
      [
        'cli_auth_credentials_store = "keyring"',
        'model_provider = "openai"',
        'openai_base_url = "https://api.openai.com/v1"',
        'forced_login_method = "api"',
        '',
        '[tui]',
        'theme = "dark"',
        ''
      ].join('\n')
    )
    expect(applyMeasuredRuntimeOwnedConfig(canonical, subscriptionHome, null, false)).toEqual(
      canonical
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
