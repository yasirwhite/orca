import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  agentSessionFailureFact,
  providerDiagnostic
} from '../../../../shared/agent-session/failures/agent-session-failure'
import { MOUNTED_LOGIN_UNAVAILABLE } from '../../../agent-session/accounts/mounted-login-files'
import { classifyMountedAccountFailure } from './mounted-account-watch-failure'
import {
  accountFailureStatus,
  accountWatchPage,
  mountedAccountWatchSnapshot,
  persistMountedAccountWatchOutcome,
  type AccountWatchIdentity
} from './mounted-account-watch-store'

afterEach(() => vi.unstubAllEnvs())

it('keeps typed allowance and reset evidence while excluding a retry and an ordinary overload', () => {
  const resetAt = 1_800_000_000_000
  const line = 'You have reached your usage limit.'
  const detail = providerDiagnostic(line, 'person')
  expect(
    classifyMountedAccountFailure(
      agentSessionFailureFact('usageLimitReached', { detail, usageLimit: { resetsAt: resetAt } }),
      'codex',
      false
    )
  ).toEqual({ cause: 'usage_limit', error: line, resetAt })
  expect(
    classifyMountedAccountFailure(
      agentSessionFailureFact('providerRetrying', { detail }),
      'codex',
      false
    )
  ).toBeNull()
  expect(
    classifyMountedAccountFailure(
      agentSessionFailureFact('providerUnavailable', {
        detail: providerDiagnostic('529 overloaded_error', 'person')
      }),
      'claude',
      false
    )
  ).toBeNull()
})

it('distinguishes a missing mount, subscription sign-in, and API key rejection', () => {
  expect(
    classifyMountedAccountFailure(
      agentSessionFailureFact('launchPreparationFailed', {
        detail: providerDiagnostic(MOUNTED_LOGIN_UNAVAILABLE, 'log')
      }),
      'claude',
      false
    )
  ).toEqual({ cause: 'login_unreachable', error: MOUNTED_LOGIN_UNAVAILABLE })
  const helperFailure = 'Your apiKeyHelper script is failing'
  expect(
    classifyMountedAccountFailure(
      agentSessionFailureFact('providerResponseFailed', {
        detail: providerDiagnostic(helperFailure, 'person')
      }),
      'claude',
      true
    )
  ).toEqual({ cause: 'login_unreachable', error: helperFailure })
  expect(
    classifyMountedAccountFailure(agentSessionFailureFact('notSignedIn'), 'claude', false)
  ).toMatchObject({ cause: 'sign_in' })
  const rejected = '401 {"error":{"type":"authentication_error","message":"invalid x-api-key"}}'
  expect(
    classifyMountedAccountFailure(
      agentSessionFailureFact('providerResponseFailed', {
        detail: providerDiagnostic(rejected, 'person')
      }),
      'claude',
      true
    )
  ).toEqual({ cause: 'billing', error: rejected.replaceAll('"', "'") })
})

it('recognizes Claude pooled 429 wording with a sentence-terminated ISO reset', () => {
  const error =
    'All available accounts have exhausted a shared session or weekly usage limit. Earliest reset at 2026-12-20T23:59:00Z.'
  expect(
    classifyMountedAccountFailure(
      agentSessionFailureFact('providerResponseFailed', {
        detail: providerDiagnostic(error, 'person')
      }),
      'claude',
      true
    )
  ).toEqual({ cause: 'usage_limit', error, resetAt: Date.parse('2026-12-20T23:59:00Z') })
})

it.skipIf(process.platform !== 'linux')(
  'persists one event per failed turn and retires an account failure only on new evidence',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-account-watch-test-'))
    vi.stubEnv('ORCA_MOUNTED_ACCOUNTS_DIR', root)
    const identity: AccountWatchIdentity = {
      provider: 'claude',
      account: 'fixture',
      generation: 'home'
    }
    const event = {
      ...identity,
      key: '0'.repeat(64),
      cause: 'usage_limit' as const,
      error: 'Usage limit reached.',
      occurredAt: 10,
      sessionId: 'fixture-session',
      title: 'Fixture'
    }
    try {
      await Promise.all([
        persistMountedAccountWatchOutcome({ kind: 'failure', event }),
        persistMountedAccountWatchOutcome({ kind: 'failure', event })
      ])
      const stored = await mountedAccountWatchSnapshot()
      const replay = accountWatchPage(stored, 0)
      expect(replay.events).toEqual([
        {
          provider: 'claude',
          account: 'fixture',
          cause: 'usage_limit',
          error: 'Usage limit reached.',
          sessionId: 'fixture-session',
          title: 'Fixture',
          occurredAt: 10,
          sequence: 1
        }
      ])
      expect(accountWatchPage(stored, 1).events).toEqual([])
      expect(accountFailureStatus(stored, identity)).toEqual({ failing: true })
      expect(accountFailureStatus(stored, { ...identity, generation: 'new-home' })).toEqual({
        failing: false
      })
      await persistMountedAccountWatchOutcome({
        kind: 'success',
        account: identity,
        occurredAt: 11
      })
      const updated = await mountedAccountWatchSnapshot()
      expect(accountFailureStatus(updated, identity)).toEqual({ failing: false })
      expect(accountWatchPage(updated, 0)).toEqual(replay)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)
