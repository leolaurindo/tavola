type TauriInternals = {
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>
}

const getTauriInternals = (): TauriInternals | null => {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals }
  return w.__TAURI_INTERNALS__ ?? null
}

/** True when the Web UI is hosted inside the Távola Tauri desktop shell. */
export const isDesktopApp = (): boolean => getTauriInternals() !== null

/** True when running inside the macOS desktop shell (overlay traffic lights). */
export const isDesktopMac = (): boolean =>
  isDesktopApp() && /Mac/i.test(navigator.platform || navigator.userAgent)

/** Sends a native OS notification via Tauri when running in Desktop mode. */
export const sendDesktopNotification = async (title: string, body: string): Promise<boolean> => {
  const invoke = getTauriInternals()?.invoke
  if (!invoke) return false
  try {
    await invoke('send_notification', { title, body })
    return true
  } catch {
    return false
  }
}
