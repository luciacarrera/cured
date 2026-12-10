/**
 * Everything that differs between running in a browser and running as a native
 * app lives here. This is the web implementation; a Capacitor build would swap
 * these for @capacitor/filesystem + share and @capacitor/preferences.
 */
import type { StateStorage } from 'zustand/middleware'

export type SaveResult =
  | { status: 'saved' }
  /** The browser wants a fresh tap before it will open the share sheet. */
  | { status: 'needs-tap'; retry: () => Promise<SaveResult> }

const isTouchDevice = () => window.matchMedia('(pointer: coarse)').matches

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Hand a generated file to the user. On computers this downloads it; on touch
 * devices (iPad) it opens the share sheet so it can go to Files, AirDrop, Mail…
 */
export async function saveFile(blob: Blob, filename: string): Promise<SaveResult> {
  const file = new File([blob], filename, { type: blob.type })
  if (!isTouchDevice() || !navigator.canShare?.({ files: [file] })) {
    download(blob, filename)
    return { status: 'saved' }
  }
  const share = async (): Promise<SaveResult> => {
    try {
      await navigator.share({ files: [file] })
    } catch (e) {
      const name = (e as Error).name
      if (name === 'NotAllowedError') return { status: 'needs-tap', retry: share }
      if (name !== 'AbortError') throw e
    }
    return { status: 'saved' }
  }
  return share()
}

/** Where saved sets live between visits. */
export const appStorage: StateStorage = {
  getItem: (name) => localStorage.getItem(name),
  setItem: (name, value) => localStorage.setItem(name, value),
  removeItem: (name) => localStorage.removeItem(name),
}

/** Ask the browser not to evict saved sets (Safari otherwise may after ~7 idle days). */
export function requestPersistentStorage() {
  navigator.storage?.persist?.().catch(() => {})
}
