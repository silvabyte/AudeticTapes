// A connection to one IndexedDB database that comes back when it's lost. iOS
// drops an app's connections while it's in the background, and every
// transaction on a dropped one throws; without reopening, saved songs and
// shelf edits would fail until the app restarted.

import { Option } from 'effect'

// Runs `use` in a new transaction. `use` starts its first request right away:
// a transaction left waiting closes by itself.
export type Transact = <A>(
  storeName: string,
  mode: IDBTransactionMode,
  use: (transaction: IDBTransaction) => Promise<A>,
) => Promise<A>

const open = (
  name: string,
  storeNames: ReadonlyArray<string>,
  onLost: () => void,
): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser can’t keep anything on this device.'))
      return
    }
    const opening = indexedDB.open(name, 1)
    opening.onupgradeneeded = () => {
      storeNames.forEach(storeName =>
        opening.result.createObjectStore(storeName),
      )
    }
    opening.onsuccess = () => {
      opening.result.onclose = onLost
      resolve(opening.result)
    }
    opening.onerror = () => reject(opening.error)
  })

const isConnectionLost = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'InvalidStateError'

// Opens on first use. Each call starts one transaction, on a fresh connection
// if the last one was lost.
export const connectTo = (
  name: string,
  storeNames: ReadonlyArray<string>,
): Transact => {
  const connection = { opening: Option.none<Promise<IDBDatabase>>() }

  const forget = (): void => {
    connection.opening = Option.none()
  }

  const database = (): Promise<IDBDatabase> =>
    Option.getOrElse(connection.opening, () => {
      const opening = open(name, storeNames, forget)
      connection.opening = Option.some(opening)
      opening.catch(forget)
      return opening
    })

  return async (storeName, mode, use) => {
    const opened = await database()
    const begin = (): Option.Option<IDBTransaction> => {
      try {
        return Option.some(opened.transaction(storeName, mode))
      } catch (error) {
        if (isConnectionLost(error)) {
          return Option.none()
        }
        throw error
      }
    }
    return Option.match(begin(), {
      onSome: use,
      onNone: async () => {
        forget()
        const reopened = await database()
        return use(reopened.transaction(storeName, mode))
      },
    })
  }
}
