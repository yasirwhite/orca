import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { readNodeFileHandleWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { mountedAccountWatchRoot } from '../../../agent-session/accounts/mounted-accounts'
import { directory } from '../../../agent-session/accounts/mounted-login-files'
import { withFileTransactionLock } from '../../../filesystem/file-transaction-lock'
import { writeRecoveryFileDurable } from '../records/agent-session-recovery-capsule-file'

export const WATCH_EVENT_LIMIT = 2048
const WATCH_PAGE_LIMIT = 128
const ACTIVE_FAILURE_LIMIT = 1024
const MAX_FILE_BYTES = 8 * 1024 * 1024

const storedEventSchema = lazyZodSchema(() =>
  z.object({
    sequence: z.number().int().positive(),
    sessionId: z.string().min(1).max(512),
    title: z.string().max(160),
    provider: z.enum(['claude', 'codex']),
    account: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    generation: z.string().max(48),
    cause: z.enum(['usage_limit', 'sign_in', 'login_unreachable', 'billing']),
    error: z.string().max(512),
    resetAt: z.number().int().positive().optional(),
    occurredAt: z.number().int().positive(),
    key: z.string().length(64)
  })
)

const watchStateSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    sequence: z.number().int().nonnegative(),
    events: z.array(storedEventSchema).max(WATCH_EVENT_LIMIT),
    active: z.array(storedEventSchema).max(ACTIVE_FAILURE_LIMIT)
  })
)

export type StoredAccountWatchEvent = z.infer<typeof storedEventSchema>
export type AccountWatchEvent = Omit<StoredAccountWatchEvent, 'key' | 'generation'>
export type AccountWatchIdentity = Pick<
  StoredAccountWatchEvent,
  'provider' | 'account' | 'generation'
>
export type AccountWatchOutcome =
  | { kind: 'failure'; event: Omit<StoredAccountWatchEvent, 'sequence'> }
  | { kind: 'success'; account: AccountWatchIdentity; occurredAt: number }

type WatchState = z.infer<typeof watchStateSchema>
const EMPTY: WatchState = { version: 1, sequence: 0, events: [], active: [] }
const pending = new Map<string, Promise<void>>()

function watchFile(): string | null {
  const root = mountedAccountWatchRoot()
  return root ? join(root, 'account-watch.json') : null
}

async function readState(path: string): Promise<WatchState> {
  try {
    await directory(dirname(path))
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const { buffer } = await readNodeFileHandleWithinLimit(file, MAX_FILE_BYTES, {
        regularFileOnly: true
      })
      return watchStateSchema.parse(JSON.parse(buffer.toString('utf8')))
    } finally {
      await file.close()
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return EMPTY
    }
    throw error
  }
}

function sameAccount(left: AccountWatchIdentity, right: AccountWatchIdentity): boolean {
  return (
    left.provider === right.provider &&
    left.account === right.account &&
    left.generation === right.generation
  )
}

function reduceOutcome(state: WatchState, input: AccountWatchOutcome): WatchState {
  if (input.kind === 'success') {
    const active = state.active.filter(
      (failure) => !sameAccount(failure, input.account) || failure.occurredAt > input.occurredAt
    )
    return active.length === state.active.length ? state : { ...state, active }
  }
  const { event } = input
  if (state.events.some(({ key }) => key === event.key)) {
    return state
  }
  const recorded = { ...event, sequence: state.sequence + 1 }
  const newerSameCause = state.active.some(
    (failure) =>
      sameAccount(failure, event) &&
      failure.cause === event.cause &&
      failure.occurredAt > event.occurredAt
  )
  const active = newerSameCause
    ? state.active
    : [
        ...state.active.filter(
          (failure) => !sameAccount(failure, event) || failure.cause !== event.cause
        ),
        recorded
      ].slice(-ACTIVE_FAILURE_LIMIT)
  return {
    version: 1,
    sequence: recorded.sequence,
    events: [...state.events, recorded].slice(-WATCH_EVENT_LIMIT),
    active
  }
}

export function persistMountedAccountWatchOutcome(outcome: AccountWatchOutcome): Promise<void> {
  const path = watchFile()
  if (!path) {
    return Promise.resolve()
  }
  const write = async (): Promise<void> => {
    await directory(dirname(path))
    await withFileTransactionLock(path, async () => {
      const state = await readState(path)
      const next = reduceOutcome(state, outcome)
      if (next !== state) {
        await writeRecoveryFileDurable(path, JSON.stringify(next))
      }
    })
  }
  const current = (pending.get(path) ?? Promise.resolve()).then(write, write)
  pending.set(path, current)
  return current.finally(() => {
    if (pending.get(path) === current) {
      pending.delete(path)
    }
  })
}

export async function drainMountedAccountWatch(): Promise<void> {
  await Promise.allSettled(pending.values())
}

export async function mountedAccountWatchSnapshot(): Promise<WatchState> {
  const path = watchFile()
  if (!path) {
    return EMPTY
  }
  await pending.get(path)
  return readState(path)
}

export function accountWatchPage(snapshot: WatchState, after: number) {
  const events: AccountWatchEvent[] = snapshot.events
    .filter(({ sequence }) => sequence > after)
    .slice(0, WATCH_PAGE_LIMIT)
    .map(({ key: _key, generation: _generation, ...event }) => event)
  return {
    events,
    oldestSequence: snapshot.events[0]?.sequence ?? snapshot.sequence + 1,
    latestSequence: snapshot.sequence
  }
}

export function accountFailureStatus(
  snapshot: WatchState,
  account: AccountWatchIdentity,
  now = Date.now()
): { failing: boolean; resetAt?: number } {
  const active = snapshot.active.filter(
    (failure) =>
      sameAccount(failure, account) && (failure.resetAt === undefined || failure.resetAt > now)
  )
  const resets = active.flatMap(({ resetAt }) => (resetAt === undefined ? [] : [resetAt]))
  return {
    failing: active.length > 0,
    ...(resets.length > 0 && resets.length === active.length
      ? { resetAt: Math.max(...resets) }
      : {})
  }
}
