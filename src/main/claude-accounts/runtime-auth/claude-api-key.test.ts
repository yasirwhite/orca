import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  _resetSecretStoreForTests,
  setSecretStore,
  type SecretStore
} from '../../../shared/secure-storage/secret-store'
import { readClaudeApiKey, saveClaudeApiKey } from './claude-api-key'
import { approveClaudeApiKey, withClaudeApiKeyLaunchEnv } from './claude-api-key-launch'
import { claudeStateFileAsync } from '../sign-in/claude-account-folder'

let home: string | undefined

afterEach(async () => {
  _resetSecretStoreForTests()
  if (home) {
    await rm(home, { recursive: true, force: true })
    home = undefined
  }
})

function asyncSecrets(
  sealing: ReturnType<NonNullable<SecretStore['describeSealing']>>
): SecretStore {
  const encryptionKey = randomBytes(32)
  return {
    describeProtectionGap: () => null,
    describeSealing: () => sealing,
    isEncryptionAvailable: () => true,
    encryptString: () => {
      throw new Error('This host supports asynchronous sealing only')
    },
    decryptString: () => {
      throw new Error('This host supports asynchronous unsealing only')
    },
    async encryptStringAsync(value, format) {
      expect(format).toBe('electron-sync')
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv)
      return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()])
    },
    async decryptStringAsync(bytes, format) {
      expect(format).toBe('electron-sync')
      const decipher = createDecipheriv('aes-256-gcm', encryptionKey, bytes.subarray(0, 12))
      decipher.setAuthTag(bytes.subarray(-16))
      return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString()
    }
  }
}

describe('Anthropic API key credential boundary', () => {
  it('requires OS sealing and keeps a saved key intact when replacement cannot be sealed', async () => {
    home = await mkdtemp(join(tmpdir(), 'orca-anthropic-secret-'))
    const key = `sk-ant-test-${randomBytes(36).toString('hex')}`
    const sealedStore = asyncSecrets({ kind: 'os-keychain' })
    setSecretStore(sealedStore)
    await approveClaudeApiKey(home, key)
    await saveClaudeApiKey(home, key)
    const ciphertext = await readFile(join(home, '.orca-anthropic-api-key'))
    expect(ciphertext.includes(Buffer.from(key))).toBe(false)
    const config = await readFile(await claudeStateFileAsync(home), 'utf8')
    expect(config).toContain(key.slice(-20))
    expect(config).not.toContain(key)

    setSecretStore(asyncSecrets({ kind: 'none', reason: 'unavailable' }))
    await expect(saveClaudeApiKey(home, `${key}replacement`)).rejects.toThrow(
      'Secure storage is unavailable'
    )
    expect(await readFile(join(home, '.orca-anthropic-api-key'))).toEqual(ciphertext)
    setSecretStore(sealedStore)
    expect(await readClaudeApiKey(home)).toBe(key)
  })

  it('pins direct Anthropic auth and refuses a configured gateway before returning any credential', async () => {
    home = await mkdtemp(join(tmpdir(), 'orca-anthropic-env-'))
    const key = `sk-ant-test-${randomBytes(36).toString('hex')}`
    setSecretStore(asyncSecrets({ kind: 'os-keychain' }))
    await saveClaudeApiKey(home, key)
    const inherited = {
      ANTHROPIC_BASE_URL: 'https://gateway.invalid',
      anthropic_base_url: 'https://another-gateway.invalid',
      CLAUDE_CODE_USE_BEDROCK: '1',
      CLAUDE_CODE_OAUTH_TOKEN: 'subscription-fixture'
    }
    const env = await withClaudeApiKeyLaunchEnv(inherited, home, home, false)
    expect(env.ANTHROPIC_BASE_URL).toBe('https://api.anthropic.com')
    expect(env.ANTHROPIC_API_KEY).toBe(key)
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBe('0')
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('')
    if (process.platform === 'win32') {
      expect(env.anthropic_base_url).toBeUndefined()
    }
    expect(inherited.CLAUDE_CODE_OAUTH_TOKEN).toBe('subscription-fixture')

    await writeFile(join(home, 'settings.json'), JSON.stringify({ env: inherited }))
    await expect(withClaudeApiKeyLaunchEnv(inherited, home, home, false)).rejects.toThrow(
      'Claude settings override authentication'
    )
  })
})
