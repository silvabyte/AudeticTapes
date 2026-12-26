// The Locker relay protocol, shared by the app and the relay Worker. The
// relay keeps only ciphertext: a fan's devices encrypt their shelf ops with a
// key derived from the Locker secret, which never leaves them. The relay has
// no accounts, emails or passwords; a Locker is a random mailbox name plus
// the SHA-256 of a write token, both derived from the secret.
//
//   PUT    /l/v1/lockers/:lockerId                     create (body: tokenHash)
//   DELETE /l/v1/lockers/:lockerId                     delete everything
//   PUT    /l/v1/lockers/:lockerId/batches/:device/:seq  one encrypted batch
//   GET    /l/v1/lockers/:lockerId/batches?after=n      snapshot + batches
//   PUT    /l/v1/lockers/:lockerId/snapshot             compacted state
//   PUT    /l/v1/lockers/:lockerId/slots/:slotId        a passkey-wrapped secret
//   DELETE /l/v1/lockers/:lockerId/slots/:slotId
//   GET    /l/v1/slots/:slotId                         find a wrapped secret
//   GET    /l/v1/health
//
// Everything under a Locker needs `Authorization: Bearer <writeToken>`. The
// one public read is a slot, which a new device fetches by the id its passkey
// returned before it can know anything else; a slot holds only the lockerId
// and the secret wrapped by that passkey's PRF output.

import { Schema } from 'effect'

export const LOCKER_PREFIX = '/l'
export const LOCKER_API = `${LOCKER_PREFIX}/v1`

export const PROTOCOL_VERSION = 1

// LIMITS (abuse caps; a shelf is kilobytes)

export const MAX_BATCH_BYTES = 256 * 1024
export const MAX_LOCKER_BYTES = 5 * 1024 * 1024
export const MAX_SLOTS = 16
export const MAX_WRITES_PER_WINDOW = 120
export const WRITE_WINDOW_MS = 10 * 60 * 1000
export const MAX_BATCHES_PER_READ = 500

// IDS: base64url of 32 random-looking bytes (lockerId) or 16 (device, slot).

export const LOCKER_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/
export const SHORT_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/
export const SEQ_PATTERN = /^\d{1,15}$/

// PATHS

export const healthPath = `${LOCKER_API}/health`
export const lockerPath = (lockerId: string): string =>
  `${LOCKER_API}/lockers/${lockerId}`
export const batchPath = (
  lockerId: string,
  device: string,
  seq: number,
): string => `${lockerPath(lockerId)}/batches/${device}/${seq}`
export const batchesPath = (lockerId: string, after: number): string =>
  `${lockerPath(lockerId)}/batches?after=${after}`
export const snapshotPath = (lockerId: string): string =>
  `${lockerPath(lockerId)}/snapshot`
export const lockerSlotPath = (lockerId: string, slotId: string): string =>
  `${lockerPath(lockerId)}/slots/${slotId}`
export const slotPath = (slotId: string): string =>
  `${LOCKER_API}/slots/${slotId}`

// WIRE

export const CreateLocker = Schema.Struct({ tokenHash: Schema.String })
export type CreateLocker = typeof CreateLocker.Type

// `data` is base64url(iv || AES-GCM ciphertext).
export const Sealed = Schema.Struct({ data: Schema.String })
export type Sealed = typeof Sealed.Type

export const PutSnapshot = Schema.Struct({
  data: Schema.String,
  // The newest batch cursor the snapshot includes. Batches up to it are
  // pruned once the snapshot is stored.
  covers: Schema.Number,
})
export type PutSnapshot = typeof PutSnapshot.Type

export const StoredBatch = Schema.Struct({
  cursor: Schema.Number,
  device: Schema.String,
  seq: Schema.Number,
  data: Schema.String,
})
export type StoredBatch = typeof StoredBatch.Type

export const BatchPage = Schema.Struct({
  // Present when the reader is behind the newest snapshot.
  snapshot: Schema.NullOr(PutSnapshot),
  batches: Schema.Array(StoredBatch),
  // Read again from here. Equal to `after` when nothing is new.
  cursor: Schema.Number,
  // More batches are waiting past this page.
  more: Schema.Boolean,
  usedBytes: Schema.Number,
})
export type BatchPage = typeof BatchPage.Type

export const PutSlot = Schema.Struct({ wrapped: Schema.String })
export type PutSlot = typeof PutSlot.Type

export const Slot = Schema.Struct({
  lockerId: Schema.String,
  wrapped: Schema.String,
})
export type Slot = typeof Slot.Type

export const Health = Schema.Struct({
  ok: Schema.Boolean,
  protocol: Schema.Number,
  software: Schema.String,
  version: Schema.String,
})
export type Health = typeof Health.Type

export const RelayError = Schema.Struct({ error: Schema.String })
export type RelayError = typeof RelayError.Type
