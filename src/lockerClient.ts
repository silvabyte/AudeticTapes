// Everything the app does with the Locker, as Effects for the root's
// Commands: create one, join one (pairing link, Locker card or passkey), sync,
// add a passkey, reveal the pairing code, leave or delete. The relay protocol
// and the sync algorithm live in ./shared; this file wires them to the device
// store, passkeys and the relay's address.

import { Effect, Option, Redacted, Schema } from 'effect'

import { relayUrl, tapesUrl } from './appOrigin'
import { withStore } from './deviceStore'
import { type DeviceSummary, type SyncSummary } from './message'
import { createPasskey, signInWithPasskey } from './passkey'
import { lockerRouter } from './route'
import { decodeBytes, encodeBytes } from './shared/base64url'
import { type DeviceState, joinLocker, leaveLocker } from './shared/device'
import { Slot, lockerPath, lockerSlotPath, slotPath } from './shared/locker'
import {
  deriveKeys,
  pairingFragment,
  randomBytes,
  toRecoveryCode,
  unwrapSecret,
  wrapSecret,
} from './shared/lockerCrypto'
import {
  type DeviceStore,
  type RelayFetch,
  SyncError,
  lockerExists,
  lockerKeysOf,
  registerLocker,
  sync,
} from './shared/sync'

const relay: RelayFetch = (path, init) =>
  fetch(`${relayUrl}${path}`, {
    ...init,
    credentials: 'omit',
    cache: 'no-store',
  })

const run = <A>(use: (store: DeviceStore) => Promise<A>) =>
  withStore(use).pipe(Effect.mapError(error => error.reason))

export const summarize = async (
  state: DeviceState,
): Promise<DeviceSummary> => ({
  ops: state.ops,
  isDurable: typeof indexedDB !== 'undefined',
  maybeLocker:
    state.locker === null
      ? Option.none()
      : Option.some({
          lockerId: (await lockerKeysOf(state.locker)).lockerId,
          pendingCount: state.pending.length,
        }),
})

export const loadDevice = run(async store => summarize(await store.read()))

const syncSummary = async (
  store: DeviceStore,
  now: number,
): Promise<SyncSummary> => {
  const result = await sync(store, relay)
  return {
    ops: result.state.ops,
    pendingCount: result.state.pending.length,
    usedBytes: result.usedBytes,
    syncedAt: now,
  }
}

export const syncNow = (now: number) => run(store => syncSummary(store, now))

const joinWithSecret = async (
  store: DeviceStore,
  secret: Uint8Array,
): Promise<DeviceSummary> => {
  const keys = await deriveKeys(secret)
  if (!(await lockerExists(relay, keys))) {
    throw new SyncError('No Locker matches that code.')
  }
  await store.update(state => joinLocker(state, encodeBytes(secret)))
  await sync(store, relay)
  return summarize(await store.read())
}

export const createLocker = run(async store => {
  const secret = randomBytes(32)
  await registerLocker(relay, await deriveKeys(secret))
  await store.update(state => joinLocker(state, encodeBytes(secret)))
  await sync(store, relay)
  return summarize(await store.read())
})

export const joinWithCode = (secret: Uint8Array) =>
  run(store => joinWithSecret(store, secret))

export const leave = run(async store =>
  summarize(await store.update(leaveLocker)),
)

export const deleteLocker = run(async store => {
  const state = await store.read()
  if (state.locker !== null) {
    const keys = await lockerKeysOf(state.locker)
    const response = await relay(lockerPath(keys.lockerId), {
      method: 'DELETE',
      headers: { authorization: `Bearer ${keys.writeToken}` },
    })
    if (!response.ok && response.status !== 403) {
      throw new SyncError('The relay couldn’t delete this Locker. Try again.')
    }
  }
  return summarize(await store.update(leaveLocker))
})

const requireSecret = (state: DeviceState): Uint8Array => {
  const maybeSecret = Option.flatMap(Option.fromNullOr(state.locker), locker =>
    decodeBytes(locker.secret),
  )
  if (Option.isNone(maybeSecret)) {
    throw new SyncError('This device isn’t in a Locker yet.')
  }
  return maybeSecret.value
}

export const revealSecret = run(async store => {
  const secret = requireSecret(await store.read())
  return {
    pairingUrl: Redacted.make(
      `${tapesUrl}${lockerRouter()}#${pairingFragment(secret)}`,
    ),
    recoveryCode: Redacted.make(toRecoveryCode(secret)),
  }
})

export const addPasskey = run(async store => {
  const state = await store.read()
  const secret = requireSecret(state)
  const keys = await deriveKeys(secret)
  const passkey = await createPasskey()
  const response = await relay(lockerSlotPath(keys.lockerId, passkey.slotId), {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${keys.writeToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      wrapped: await wrapSecret(passkey.prfOutput, secret, passkey.slotId),
    }),
  })
  if (!response.ok) {
    throw new SyncError('The relay couldn’t store the passkey. Try again.')
  }
  return summarize(state)
})

const decodeSlot = Schema.decodeUnknownOption(Slot)

export const unlockWithPasskey = run(async store => {
  const signIn = await signInWithPasskey()
  const response = await relay(slotPath(signIn.slotId))
  if (response.status === 404) {
    throw new SyncError('That passkey isn’t linked to a Locker any more.')
  }
  const maybeSlot = decodeSlot(await response.json().catch(() => null))
  if (!response.ok || Option.isNone(maybeSlot)) {
    throw new SyncError('Can’t reach the Locker relay. You may be offline.')
  }
  const maybeSecret = await unwrapSecret(
    signIn.prfOutput,
    maybeSlot.value.wrapped,
    signIn.slotId,
  )
  if (Option.isNone(maybeSecret)) {
    throw new SyncError('That passkey couldn’t open its Locker.')
  }
  return joinWithSecret(store, maybeSecret.value)
})

export const printCard = Effect.sync(() => window.print())
