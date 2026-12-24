import type { SyncedState } from "./neon-repository"

const DB_NAME = "ob-analytical-neon-cache"
const STORE_NAME = "snapshots"
const KEY = "current-v4"
const CACHE_SCHEMA_VERSION = 4

interface CachedEntry {
  version?: number
  cacheKey: string
  revision: string
  state: SyncedState
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function readCachedSnapshot(cacheKey: string, revision: string): Promise<SyncedState | null> {
  try {
    const db = await openDb()
    const entry = await new Promise<CachedEntry | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly")
      const req = tx.objectStore(STORE_NAME).get(KEY)
      req.onsuccess = () => resolve(req.result as CachedEntry | undefined)
      req.onerror = () => reject(req.error)
    })
    db.close()
    if (!entry || entry.version !== CACHE_SCHEMA_VERSION || entry.cacheKey !== cacheKey || entry.revision !== revision) return null
    return entry.state
  } catch {
    return null
  }
}

export async function writeCachedSnapshot(cacheKey: string, revision: string, state: SyncedState): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite")
      tx.objectStore(STORE_NAME).put({ version: CACHE_SCHEMA_VERSION, cacheKey, revision, state } satisfies CachedEntry, KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export async function clearCachedSnapshot(): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite")
      tx.objectStore(STORE_NAME).delete(KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  } catch {
    // Ignore storage errors.
  }
}
