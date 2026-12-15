import { describe, expect, it, vi } from 'vitest'
import type { ClaudeCommandOptions } from './claude-command-process'
import { parseClaudePastedCodeSignInLink, runClaudePastedCodeLogin } from './claude-pasted-code-login'

const FULL_LINK =
  'https://claude.com/cai/oauth/authorize?code=true&client_id=c&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&code_challenge=x&code_challenge_method=S256&state=s'
// Claude Code 2.1.330+ prints this shortened form of the pasted-code link.
const SHORT_LINK = 'https://claude.ai/oauth/authorize?z-NZrn99lU0utPsxoS7gLTLznomO3DEOpwXwGKyRG4zJs'
const hyperlink = (url: string): string => `\x1b]8;;${url}\x07${url}\x1b]8;;\x07\n`

describe('parseClaudePastedCodeSignInLink', () => {
  it.each([FULL_LINK, SHORT_LINK])('accepts %s', (link) => {
    expect(parseClaudePastedCodeSignInLink(`Visit:\n${hyperlink(link)}Paste code > `)).toBe(link)
  })

  it.each([
    FULL_LINK.replace('https%3A%2F%2Fplatform.claude.com', 'http%3A%2F%2Flocalhost%3A123'),
    FULL_LINK.replace('https%3A%2F%2Fplatform.claude.com', 'http%3A%2F%2F127.0.0.1%3A123'),
    'https://platform.claude.com/oauth/authorize?code=true',
    'https://claude.ai/x/cai/oauth/authorize?z-abc',
    'https://claude.ai/login'
  ])('rejects %s', (link) => {
    expect(parseClaudePastedCodeSignInLink(hyperlink(link))).toBeNull()
  })
})

it('relays a code in the desktop without substituting a browser helper', async () => {
  const onPrompt = vi.fn()
  const received = Promise.withResolvers<string>()
  const run = vi.fn(async (_args, _folder, _timeout, options?: ClaudeCommandOptions) => {
    expect(options?.browser).toBeUndefined()
    options?.onStdin?.((code) => received.resolve(code))
    options?.onStdout?.(`Visit:\n${hyperlink(FULL_LINK)}`)
    expect(await received.promise).toBe('fixture-code#fixture-state\n')
    return ''
  })
  await runClaudePastedCodeLogin(
    { windowsPath: 'D:\\config', linuxPath: null, wslDistro: null },
    run,
    {
      signal: new AbortController().signal,
      onPrompt,
      nextCode: async () => 'fixture-code#fixture-state'
    },
    () => {},
    true
  )
  expect(onPrompt).toHaveBeenCalledExactlyOnceWith({ url: FULL_LINK, userCode: null, needsCode: true })
})
