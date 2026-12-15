export function resolveRuntimeWebSocketPort(
  env: NodeJS.ProcessEnv,
  { isE2E, isDev }: { isE2E: boolean; isDev: boolean }
): number | undefined {
  if (isE2E) {
    // Use OS-assigned ports for concurrent E2E Electron instances to avoid EADDRINUSE.
    const requested = env.ORCA_E2E_RUNTIME_WS_PORT
    const port = requested === undefined ? 0 : Number(requested)
    if (!Number.isInteger(port) || port < 0 || port > 65_535) {
      throw new Error(`Invalid ORCA_E2E_RUNTIME_WS_PORT value: ${requested}`)
    }
    return port
  }

  if (!isDev) {
    return undefined
  }

  // STA-1511: keep dev ports separate from packaged Orca and stable for paired devices.
  const requested = env.ORCA_DEV_RUNTIME_WS_PORT
  const port = requested === undefined ? 6769 : Number(requested)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`Invalid ORCA_DEV_RUNTIME_WS_PORT value: ${requested}`)
  }
  return port
}
