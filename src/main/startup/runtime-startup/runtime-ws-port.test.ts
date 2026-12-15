import { describe, expect, it } from 'vitest'
import { resolveRuntimeWebSocketPort } from './runtime-ws-port'

describe('resolveRuntimeWebSocketPort', () => {
  const dev = { isDev: true, isE2E: false }
  const e2e = { isDev: true, isE2E: true }

  it('keeps the default dev port and permits a preview port outside E2E', () => {
    expect(resolveRuntimeWebSocketPort({}, dev)).toBe(6769)
    expect(resolveRuntimeWebSocketPort({ ORCA_DEV_RUNTIME_WS_PORT: '60942' }, dev)).toBe(60942)
  })

  it.each(['0', '', 'x', '1.5', '65536'])('rejects an invalid dev port %j', (port) => {
    expect(() => resolveRuntimeWebSocketPort({ ORCA_DEV_RUNTIME_WS_PORT: port }, dev)).toThrow(
      'Invalid ORCA_DEV_RUNTIME_WS_PORT'
    )
  })

  it('preserves the separate E2E port and continues to allow OS assignment', () => {
    expect(resolveRuntimeWebSocketPort({ ORCA_DEV_RUNTIME_WS_PORT: '60942' }, e2e)).toBe(0)
    expect(resolveRuntimeWebSocketPort({ ORCA_E2E_RUNTIME_WS_PORT: '60942' }, e2e)).toBe(60942)
  })

  it('leaves packaged app ports to the runtime server', () => {
    expect(
      resolveRuntimeWebSocketPort(
        { ORCA_DEV_RUNTIME_WS_PORT: '60942' },
        { isDev: false, isE2E: false }
      )
    ).toBeUndefined()
  })
})
