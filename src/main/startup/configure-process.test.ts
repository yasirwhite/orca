import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { app } from 'electron'
import { configureDevUserDataPath, patchPackagedProcessPath } from './configure-process'

vi.mock('electron', () => ({ app: { isPackaged: true, setPath: vi.fn() } }))

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
const originalPath = process.env.PATH
const originalPathCapital = process.env.Path

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  if (originalPlatform) {
    Object.defineProperty(process, 'platform', originalPlatform)
  }
  process.env.PATH = originalPath
  if (originalPathCapital === undefined) {
    delete process.env.Path
  } else {
    process.env.Path = originalPathCapital
  }
})

it('keeps the configured dev home and user data paths together', () => {
  const home = homedir()
  const profile = join(home, 'preview-profile')
  vi.stubEnv('ORCA_E2E_USER_DATA_DIR', undefined)
  vi.stubEnv('ORCA_DEV_USER_DATA_PATH', profile)
  vi.stubEnv('ORCA_DEV_HOME_DIR', home)

  configureDevUserDataPath(true)

  expect(app.setPath).toHaveBeenCalledWith('home', home)
  expect(app.setPath).toHaveBeenCalledWith('userData', profile)
})

it('rejects a custom dev home that differs from the actual process home', () => {
  const home = homedir()
  vi.stubEnv('ORCA_E2E_USER_DATA_DIR', undefined)
  vi.stubEnv('ORCA_DEV_USER_DATA_PATH', join(home, 'preview-profile'))
  vi.stubEnv('ORCA_DEV_HOME_DIR', join(home, 'other-home'))

  expect(() => configureDevUserDataPath(true)).toThrow(
    'Refusing to start Orca dev outside its configured home'
  )
  expect(app.setPath).not.toHaveBeenCalled()
})

it('prepends Windows shims and appends npm, pnpm, and Yarn bins behind the inherited PATH', () => {
  const home = homedir()
  const system = 'C:\\Windows\\System32'
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  delete process.env.Path
  process.env.PATH = system

  patchPackagedProcessPath()

  const segments = (process.env.PATH ?? '').split(';')
  for (const shim of [join(home, '.volta', 'bin'), join(home, '.local', 'bin')]) {
    expect(segments.indexOf(shim)).toBeGreaterThan(-1)
    expect(segments.indexOf(shim)).toBeLessThan(segments.indexOf(system))
  }
  for (const fallback of [
    join(home, 'AppData', 'Roaming', 'npm'),
    join(home, 'AppData', 'Local', 'pnpm'),
    join(home, 'AppData', 'Local', 'Yarn', 'bin')
  ]) {
    expect(segments.indexOf(fallback)).toBeGreaterThan(segments.indexOf(system))
  }
})
