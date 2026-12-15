import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getSecretStore } from '../../../shared/secure-storage/secret-store'
import { inCredentialFileOrder, stageCredentialFile } from '../../credentials/credential-file-io'

const KEY_UNAVAILABLE = 'The Anthropic API key is unavailable. Replace it in Usage & Accounts.'

export function claudeApiKeyFile(home: string): string {
  return join(home, '.orca-anthropic-api-key')
}

export function normalizeClaudeApiKey(input: unknown): string {
  const key = typeof input === 'string' ? input.trim() : ''
  if (key.length > 1024 || !/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) {
    throw new Error('Enter an Anthropic API key.')
  }
  return key
}

export function hasClaudeApiKey(home: string): boolean {
  return existsSync(claudeApiKeyFile(home))
}

export function claudeApiKeySecureStore(): ReturnType<typeof getSecretStore> {
  const store = getSecretStore()
  if (store.describeSealing?.().kind !== 'os-keychain' || store.mockKeychain?.()) {
    throw new Error('Secure storage is unavailable on this device.')
  }
  return store
}

export async function saveClaudeApiKey(home: string, key: string): Promise<void> {
  const path = claudeApiKeyFile(home)
  return inCredentialFileOrder(path, async () => {
    const store = claudeApiKeySecureStore()
    try {
      const sealed = store.encryptStringAsync
        ? await store.encryptStringAsync(key, 'electron-sync')
        : store.encryptString(key)
      await stageCredentialFile(path, sealed, { durable: true })
    } catch {
      throw new Error('The Anthropic API key could not be saved securely.')
    }
  })
}

export async function readClaudeApiKey(home: string): Promise<string> {
  const path = claudeApiKeyFile(home)
  return inCredentialFileOrder(path, async () => {
    try {
      const store = claudeApiKeySecureStore()
      const sealed = await readFile(path)
      const key = store.decryptStringAsync
        ? await store.decryptStringAsync(sealed, 'electron-sync')
        : store.decryptString(sealed)
      return normalizeClaudeApiKey(key)
    } catch {
      throw new Error(KEY_UNAVAILABLE)
    }
  })
}
