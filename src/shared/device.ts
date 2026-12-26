// What one device keeps: its id, the merged op log, the ops it hasn't synced
// yet, and (when it joined a Locker) the Locker secret and sync position.
// Pure state transitions; ../deviceStore.ts persists them in IndexedDB and
// ./sync.ts moves them through the relay.

import { Array, Schema } from 'effect'

import { type Op, Op as OpSchema, merge } from './shelf'

export const LockerRecord = Schema.Struct({
  // base64url of the 32-byte Locker secret.
  secret: Schema.String,
  // The newest relay batch cursor this device has read.
  cursor: Schema.Number,
  // The last batch number this device wrote.
  seq: Schema.Number,
})
export type LockerRecord = typeof LockerRecord.Type

export const DeviceState = Schema.Struct({
  deviceId: Schema.String,
  ops: Schema.Array(OpSchema),
  pending: Schema.Array(OpSchema),
  locker: Schema.NullOr(LockerRecord),
})
export type DeviceState = typeof DeviceState.Type

export const DeviceStateJson = Schema.fromJsonString(DeviceState)
export const encodeDeviceState = Schema.encodeSync(DeviceStateJson)
export const decodeDeviceState = Schema.decodeUnknownOption(DeviceStateJson)

export const freshDevice = (deviceId: string): DeviceState => ({
  deviceId,
  ops: [],
  pending: [],
  locker: null,
})

const sameOp = (a: Op, b: Op): boolean =>
  a.at === b.at && a.device === b.device && a.key === b.key

export const withoutPending = (
  state: DeviceState,
  pushed: ReadonlyArray<Op>,
): DeviceState => ({
  ...state,
  pending: Array.filter(
    state.pending,
    op => !Array.some(pushed, pushedOp => sameOp(op, pushedOp)),
  ),
})

export const withRemoteOps = (
  state: DeviceState,
  remote: ReadonlyArray<Op>,
): DeviceState => ({ ...state, ops: merge([...state.ops, ...remote]) })

// Joining a Locker: everything already on this device goes up with the
// first sync, so a shelf built before signing in isn't lost.
export const joinLocker = (
  state: DeviceState,
  secret: string,
): DeviceState => ({
  ...state,
  locker: { secret, cursor: 0, seq: 0 },
  pending: state.ops,
})

export const leaveLocker = (state: DeviceState): DeviceState => ({
  ...state,
  locker: null,
  pending: [],
})
