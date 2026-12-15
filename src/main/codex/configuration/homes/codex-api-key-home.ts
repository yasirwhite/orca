import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { upsertTopLevelSettingsInContent } from '../settings/codex-config-settings-upsert'

export const CODEX_API_KEY_HOME_MARKER = '.orca-openai-api-key-account'

export function isCodexApiKeyHome(home: string): boolean {
  return existsSync(join(home, CODEX_API_KEY_HOME_MARKER))
}

export function applyCodexApiKeyHomeConfig(config: string, home: string): string {
  return isCodexApiKeyHome(home)
    ? upsertTopLevelSettingsInContent(
        config,
        new Map([
          ['cli_auth_credentials_store', '"keyring"'],
          ['model_provider', '"openai"'],
          ['openai_base_url', '"https://api.openai.com/v1"'],
          ['forced_login_method', '"api"']
        ])
      )
    : config
}
