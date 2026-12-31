// The device state (../shared/device.ts) in IndexedDB. One record, read and
// written in a single transaction, so two edits landing together never lose
// each other. Falls back to memory when IndexedDB is unavailable (private
// modes, some embedded browsers): the app still works, it just forgets.

import { Data, Effect, Option } from 'effect'
import { ManagedResource } from 'foldkit'

import { connectTo } from './idb'
import { encodeBytes } from './shared/base64url'
import {
  type DeviceState,
  decodeDeviceState,
  encodeDeviceState,
  freshDevice,
} from './shared/device'
import { randomBytes } from './shared/lockerCrypto'
import { type DeviceStore, memoryStore } from './shared/sync'

const DATABASE_NAME = 'audetic-tapes'
const STORE_NAME = 'device'
const RECORD_KEY = 'state'

export const newDeviceId = (): string => encodeBytes(randomBytes(16))

const readState = (record: unknown): Option.Option<DeviceState> =>
  typeof record === 'string' ? decodeDeviceState(record) : Option.none()

const changeState = (
  transaction: IDBTransaction,
  change: (state: DeviceState) => DeviceState,
): Promise<DeviceState> =>
  new Promise((resolve, reject) => {
    const store = transaction.objectStore(STORE_NAME)
    const read = store.get(RECORD_KEY)
    const result = { state: freshDevice(newDeviceId()) }
    read.onsuccess = () => {
      const current = Option.getOrElse(
        readState(read.result),
        () => result.state,
      )
      result.state = change(current)
      store.put(encodeDeviceState(result.state), RECORD_KEY)
    }
    transaction.oncomplete = () => resolve(result.state)
    // NOTE: Every failure ends in abort, a failed request's included (its
    // error bubbles first, before transaction.error is set, so rejecting
    // there would reject with nothing).
    transaction.onabort = () => {
      const error = transaction.error
      reject(
        error?.name === 'QuotaExceededError'
          ? new Error(
              'This device is out of room. Remove a saved tape to make space.',
            )
          : (error ?? new Error('This device couldn’t save that.')),
      )
    }
  })

const openStore = (): Promise<DeviceStore> => {
  const transact = connectTo(DATABASE_NAME, [STORE_NAME])
  const update = (change: (state: DeviceState) => DeviceState) =>
    transact(STORE_NAME, 'readwrite', transaction =>
      changeState(transaction, change),
    )
  const store: DeviceStore = { read: () => update(state => state), update }
  // Only opens the database: a shelf that can't be read must say so, not be
  // swapped for an empty one.
  return transact(STORE_NAME, 'readonly', () => Promise.resolve()).then(
    () => store,
    () => memoryStore(freshDevice(newDeviceId())),
  )
}

// RESOURCE: the root acquires the store once at boot; Commands get it here.

export const DeviceStoreResource =
  ManagedResource.tag<DeviceStore>()('DeviceStore')
export type DeviceStoreService = ManagedResource.ServiceOf<
  typeof DeviceStoreResource
>

export const deviceStoreResource = {
  resource: DeviceStoreResource,
  acquire: () => Effect.promise(openStore),
  release: () => Effect.void,
}

// A failed device-store or Locker step, already worded for a fan.
export class StoreError extends Data.TaggedError('StoreError')<{
  readonly reason: string
}> {}

const describe = (error: unknown): string =>
  error instanceof Error && error.message !== ''
    ? error.message
    : 'Something went wrong on this device.'

export const withStore = <A>(use: (store: DeviceStore) => Promise<A>) =>
  DeviceStoreResource.get.pipe(
    Effect.mapError(
      () => new StoreError({ reason: 'This device’s storage isn’t open yet.' }),
    ),
    Effect.flatMap(store =>
      Effect.tryPromise({
        try: () => use(store),
        catch: error => new StoreError({ reason: describe(error) }),
      }),
    ),
  )
