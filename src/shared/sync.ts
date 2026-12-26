// Moving a device's shelf through the Locker relay. Every op leaves the
// device sealed with the Locker key and arrives sealed; the relay sees only
// ciphertext, batch numbers and sizes.
//
// One sync: register the Locker (idempotent), push the outbox as one batch,
// pull everything newer than this device's cursor (a snapshot first when the
// device is behind one), merge, and compact into a snapshot when the backlog
// grew long. Merging is idempotent, so a batch read twice, or a device's own
// batch read back, changes nothing.

import { Array, Option, Schema } from 'effect'

import { decodeBytes } from './base64url'
import {
  type DeviceState,
  type LockerRecord,
  withRemoteOps,
  withoutPending,
} from './device'
import {
  BatchPage,
  batchPath,
  batchesPath,
  lockerPath,
  snapshotPath,
} from './locker'
import {
  type LockerKeys,
  deriveKeys,
  open,
  seal,
  tokenHash,
} from './lockerCrypto'
import { type Op, decodeOps, encodeOps, merge } from './shelf'

// Where the device state lives. `update` must apply its function atomically.
export interface DeviceStore {
  readonly read: () => Promise<DeviceState>
  readonly update: (
    change: (state: DeviceState) => DeviceState,
  ) => Promise<DeviceState>
}

// fetch, rooted at the relay.
export type RelayFetch = (path: string, init?: RequestInit) => Promise<Response>

export class SyncError extends Error {}

export const COMPACT_AFTER_BATCHES = 32
const MAX_PAGES_PER_SYNC = 20

const describeStatus = (status: number): string =>
  status === 401 || status === 403
    ? 'The relay doesn’t recognise this Locker.'
    : status === 429
      ? 'Syncing too often. Tapes will try again in a few minutes.'
      : status === 507
        ? 'This Locker is full.'
        : `The relay answered ${status}.`

const expectOk = async (response: Promise<Response>): Promise<Response> => {
  const settled = await response.catch(() => {
    throw new SyncError('Can’t reach the Locker relay. You may be offline.')
  })
  if (!settled.ok) {
    throw new SyncError(describeStatus(settled.status))
  }
  return settled
}

const bearer = (keys: LockerKeys): Record<string, string> => ({
  authorization: `Bearer ${keys.writeToken}`,
  'content-type': 'application/json',
})

export const lockerKeysOf = async (
  locker: LockerRecord,
): Promise<LockerKeys> => {
  const maybeSecret = decodeBytes(locker.secret)
  if (Option.isNone(maybeSecret)) {
    throw new SyncError('The Locker secret on this device is damaged.')
  }
  return deriveKeys(maybeSecret.value)
}

// Creates the Locker on the relay, or confirms it is ours.
export const registerLocker = async (
  relay: RelayFetch,
  keys: LockerKeys,
): Promise<void> => {
  await expectOk(
    relay(lockerPath(keys.lockerId), {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tokenHash: await tokenHash(keys.writeToken) }),
    }),
  )
}

// Whether a Locker exists for these keys (a pairing code or a recovery card
// that doesn't match anything answers false).
export const lockerExists = async (
  relay: RelayFetch,
  keys: LockerKeys,
): Promise<boolean> => {
  const response = await relay(batchesPath(keys.lockerId, 0), {
    headers: bearer(keys),
  }).catch(() => {
    throw new SyncError('Can’t reach the Locker relay. You may be offline.')
  })
  if (response.status === 403) {
    return false
  }
  if (!response.ok) {
    throw new SyncError(describeStatus(response.status))
  }
  return true
}

const openOps = async (
  keys: LockerKeys,
  data: string,
): Promise<ReadonlyArray<Op>> =>
  Option.getOrElse(Option.flatMap(await open(keys, data), decodeOps), () => [])

const decodePage = Schema.decodeUnknownSync(BatchPage)

export interface SyncResult {
  readonly state: DeviceState
  readonly pushed: number
  readonly pulled: number
  readonly usedBytes: number
}

const push = async (
  store: DeviceStore,
  relay: RelayFetch,
  keys: LockerKeys,
  deviceId: string,
): Promise<number> => {
  const state = await store.read()
  const locker = state.locker
  if (locker === null || Array.isReadonlyArrayEmpty(state.pending)) {
    return 0
  }
  const outbox = state.pending
  const seq = locker.seq + 1
  await expectOk(
    relay(batchPath(keys.lockerId, deviceId, seq), {
      method: 'PUT',
      headers: bearer(keys),
      body: JSON.stringify({ data: await seal(keys, encodeOps(outbox)) }),
    }),
  )
  await store.update(current => ({
    ...withoutPending(current, outbox),
    locker: current.locker === null ? null : { ...current.locker, seq },
  }))
  return outbox.length
}

interface Pulled {
  readonly pulled: number
  readonly usedBytes: number
}

const pull = async (
  store: DeviceStore,
  relay: RelayFetch,
  keys: LockerKeys,
  page = 0,
  sofar: Pulled = { pulled: 0, usedBytes: 0 },
): Promise<Pulled> => {
  const state = await store.read()
  if (state.locker === null || page >= MAX_PAGES_PER_SYNC) {
    return sofar
  }
  const response = await expectOk(
    relay(batchesPath(keys.lockerId, state.locker.cursor), {
      headers: bearer(keys),
    }),
  )
  const batchPage = decodePage(await response.json())
  const snapshotOps =
    batchPage.snapshot === null
      ? []
      : await openOps(keys, batchPage.snapshot.data)
  const batchOps = await Promise.all(
    Array.map(batchPage.batches, batch => openOps(keys, batch.data)),
  )
  await store.update(current => ({
    ...withRemoteOps(current, [...snapshotOps, ...Array.flatten(batchOps)]),
    locker:
      current.locker === null
        ? null
        : { ...current.locker, cursor: batchPage.cursor },
  }))
  const next = {
    pulled: sofar.pulled + batchPage.batches.length,
    usedBytes: batchPage.usedBytes,
  }
  return batchPage.more ? pull(store, relay, keys, page + 1, next) : next
}

const compact = async (
  store: DeviceStore,
  relay: RelayFetch,
  keys: LockerKeys,
): Promise<void> => {
  const state = await store.read()
  if (state.locker === null) {
    return
  }
  await expectOk(
    relay(snapshotPath(keys.lockerId), {
      method: 'PUT',
      headers: bearer(keys),
      body: JSON.stringify({
        data: await seal(keys, encodeOps(merge(state.ops))),
        covers: state.locker.cursor,
      }),
    }),
  )
}

export const sync = async (
  store: DeviceStore,
  relay: RelayFetch,
): Promise<SyncResult> => {
  const initial = await store.read()
  if (initial.locker === null) {
    throw new SyncError('This device isn’t in a Locker yet.')
  }
  const keys = await lockerKeysOf(initial.locker)
  await registerLocker(relay, keys)
  const pushed = await push(store, relay, keys, initial.deviceId)
  const { pulled, usedBytes } = await pull(store, relay, keys)
  if (pulled >= COMPACT_AFTER_BATCHES) {
    // NOTE: A failed compaction leaves the batches in place; the next sync
    // tries again. Nothing is lost either way.
    await compact(store, relay, keys).catch(() => undefined)
  }
  return { state: await store.read(), pushed, pulled, usedBytes }
}

// In-memory store, for tests and for running without IndexedDB.
export const memoryStore = (initial: DeviceState): DeviceStore => {
  const cell = { state: initial }
  return {
    read: async () => cell.state,
    update: async change => {
      cell.state = change(cell.state)
      return cell.state
    },
  }
}
