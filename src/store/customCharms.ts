import { create } from 'zustand'
import type { CustomCharmType } from '../types'

/**
 * Charms the user uploaded as STL files. They stay on this device: the meshes are too big
 * for localStorage, so they live in IndexedDB, and this store holds them in memory once
 * loaded. Sets only refer to them by type (`custom:<id>`).
 */
export interface CustomCharm {
  type: CustomCharmType
  name: string
  /** Non-indexed triangles in charm space (mm, sitting on y = 0, growing +Y). */
  positions: Float32Array
  /** Top-view picture for the palette, as a data URL. */
  thumbnail: string
  createdAt: number
}

interface CustomCharmState {
  charms: CustomCharm[]
  /** Whether the saved charms have been read. False only if reading outlasted the wait at startup. */
  loaded: boolean
  add: (charm: CustomCharm) => Promise<void>
  remove: (type: CustomCharmType) => Promise<void>
}

const DB_NAME = 'cured-charms'
const STORE = 'charms'

let dbPromise: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'type' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await db()).transaction(STORE, mode)
  const req = fn(tx.objectStore(STORE))
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export const useCustomCharms = create<CustomCharmState>()((set) => ({
  charms: [],
  loaded: false,
  add: async (charm) => {
    await run('readwrite', (s) => s.put(charm))
    set((s) => ({ charms: [...s.charms.filter((c) => c.type !== charm.type), charm] }))
  },
  remove: async (type) => {
    await run('readwrite', (s) => s.delete(type))
    set((s) => ({ charms: s.charms.filter((c) => c.type !== type) }))
  },
}))

export const customCharm = (type: string) => useCustomCharms.getState().charms.find((c) => c.type === type)

export const newCustomCharmType = (): CustomCharmType => `custom:${Math.random().toString(36).slice(2, 10)}`

/** Longest the app waits for the saved charms before showing without them (ms). */
const LOAD_WAIT_MS = 3000

/**
 * Read the uploaded charms into memory. Awaited before the app first renders, so no saved
 * set draws a placeholder for a charm that just hadn't loaded yet. It resolves after at
 * most LOAD_WAIT_MS; a read that takes longer still lands when it finishes.
 */
export function loadCustomCharms(): Promise<void> {
  const read = run<CustomCharm[]>('readonly', (s) => s.getAll())
    .then((all) => {
      all.sort((a, b) => a.createdAt - b.createdAt)
      // Keep anything uploaded while the read was still going.
      const added = useCustomCharms.getState().charms.filter((c) => !all.some((a) => a.type === c.type))
      useCustomCharms.setState({ charms: [...all, ...added], loaded: true })
    })
    // No IndexedDB (e.g. some private modes): the app works without uploaded charms.
    .catch(() => useCustomCharms.setState({ loaded: true }))
  return Promise.race([read, new Promise<void>((resolve) => setTimeout(resolve, LOAD_WAIT_MS))])
}
