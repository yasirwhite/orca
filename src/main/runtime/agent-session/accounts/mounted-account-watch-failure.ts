import type { AgentSessionFailureFact } from '../../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureSentence } from '../../../../shared/agent-session/failures/agent-session-failure-words'
import { redactString } from '../../../../shared/observability/redactor'
import {
  MOUNTED_LOGIN_FILESYSTEM_UNAVAILABLE,
  MOUNTED_LOGIN_UNAVAILABLE
} from '../../../agent-session/accounts/mounted-login-files'

export type WatchedAccountProvider = 'claude' | 'codex'
export type WatchedAccountCause = 'usage_limit' | 'sign_in' | 'login_unreachable' | 'billing'
export type WatchedAccountFailure = {
  cause: WatchedAccountCause
  error: string
  resetAt?: number
}

const billingMessage =
  /\b(?:billing_error|insufficient_quota|enforced_spend_limit_reached|api_key_spend_limit_exceeded|credit balance is too low|payment required)\b/i
const keyRejected =
  /\b(?:invalid[_ -](?:x[_ -])?api[_ -]key|incorrect api key|api key (?:was )?(?:invalid|revoked|rejected))\b/i
const signInMessage =
  /\b(?:authentication_error|authentication_failed|invalid_grant|invalid_token|not (?:logged|signed) in|could not resolve authentication method|(?:oauth|access|refresh) token (?:(?:has|is) )?(?:expired|revoked|invalid)|invalid (?:auth|bearer) token)\b/i
const keyHelperFailed =
  /\b(?:apiKeyHelper (?:script is failing|failed|did not return a valid value)|error getting api key from apiKeyHelper)\b/i
const usageMessage =
  /\b(?:usage[_ ]limit[_ ](?:reached|exceeded)|subscription (?:usage )?limit|all available accounts have exhausted a shared session or weekly usage limit)\b/i
const rateLimitWithReset = /\b(?:rate[_ ]limit[_ ]error|rate limit(?: reached| exceeded)?)\b/i
const resetTime =
  /\b(?:resets?(?:[ _]at)?|reset_at|retry at)\s*[:=]?\s*["']?(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)|\d{10}(?:\d{3})?)(?=$|[\s"',.}])/i

export function safeAccountWatchLine(text: string): string {
  return redactString(text)
    .replace(/orca:\/{2}\S+/gi, '[redacted:pairing]')
    .replaceAll('"', "'")
    .split(/\r?\n|[\u2028\u2029]/u, 1)[0]
    .trim()
    .slice(0, 512)
}

function errorResetAt(line: string): number | undefined {
  const field = resetTime.exec(line)?.[1]
  if (!field) {
    return undefined
  }
  const epoch = /^\d+$/.test(field)
    ? Number(field) * (field.length === 10 ? 1000 : 1)
    : Date.parse(field)
  return Number.isSafeInteger(epoch) && epoch > 0 ? epoch : undefined
}

function matchingLine(detail: string, pattern: RegExp): string | undefined {
  return detail.split(/\r?\n/).find((line) => pattern.test(line))
}

export function classifyMountedAccountFailure(
  fact: AgentSessionFailureFact,
  provider: WatchedAccountProvider,
  apiKey: boolean
): WatchedAccountFailure | null {
  if (
    fact.kind === 'providerRetrying' ||
    fact.kind === 'cancelled' ||
    fact.kind === 'providerSafetyStopped'
  ) {
    return null
  }
  const detail = fact.detail?.text ?? ''
  const make = (
    cause: WatchedAccountCause,
    line?: string,
    resetAt?: number
  ): WatchedAccountFailure => ({
    cause,
    error:
      safeAccountWatchLine(line ?? detail) ||
      agentSessionFailureSentence(fact, 'row', { provider }),
    ...(resetAt === undefined ? {} : { resetAt })
  })
  const mountLine = [MOUNTED_LOGIN_FILESYSTEM_UNAVAILABLE, MOUNTED_LOGIN_UNAVAILABLE].find((line) =>
    detail.includes(line)
  )
  if (mountLine) {
    return make('login_unreachable', mountLine)
  }
  const helper = matchingLine(detail, keyHelperFailed)
  if (helper) {
    return make('login_unreachable', helper)
  }
  const billing = matchingLine(detail, billingMessage) ?? matchingLine(detail, keyRejected)
  if (billing || fact.usageLimit?.window === 'credits') {
    return make('billing', billing, fact.usageLimit?.resetsAt)
  }
  const signIn = matchingLine(detail, signInMessage)
  if (fact.kind === 'notSignedIn' || signIn) {
    return make(apiKey ? 'billing' : 'sign_in', signIn)
  }
  const usage = matchingLine(detail, usageMessage)
  const resetAt = fact.usageLimit?.resetsAt ?? errorResetAt(detail)
  const rateLimit = resetAt === undefined ? undefined : matchingLine(detail, rateLimitWithReset)
  return fact.kind === 'usageLimitReached' || usage || rateLimit
    ? make('usage_limit', usage ?? rateLimit, resetAt)
    : null
}
