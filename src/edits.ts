// Edits: what a fan did, before it is stamped into shelf ops.

import { Array, Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

import { type DeviceState } from './shared/device'
import * as Hlc from './shared/hlc'
import {
  Collected,
  type Op,
  followKey,
  latestStamp,
  merge,
  mixKey,
  prefKey,
  saveKey,
  tapeKey,
} from './shared/shelf'
import { TapeRef, parseRef } from './shared/tapeRef'

const isEvolutionRef = (ref: string): boolean =>
  Option.exists(parseRef(ref), tape => tape._tag === 'Evolution')

export const Edit = defineTaggedUnion({
  Follow: { origin: Schema.String, name: Schema.String },
  Unfollow: { origin: Schema.String },
  Save: {
    origin: Schema.String,
    songId: Schema.String,
    title: Schema.String,
    artist: Schema.String,
  },
  Unsave: { origin: Schema.String, songId: Schema.String },
  Collect: {
    ref: TapeRef,
    title: Schema.String,
    artist: Schema.String,
    trackCount: Schema.Number,
    seenTakes: Schema.Array(Schema.String),
  },
  Uncollect: { ref: TapeRef },
  // Rewrites a collected Evolution tape's seen takes, keeping the rest.
  SeeTakes: { tape: Collected, seenTakes: Schema.Array(Schema.String) },
  PutMix: { mixId: Schema.String, code: Schema.String },
  DeleteMix: { mixId: Schema.String },
  SetPref: { name: Schema.String, value: Schema.String },
  // Sets a pref to the time the edit is stamped (e.g. "Inbox read at").
  MarkPrefNow: { name: Schema.String },
})
export type Edit = typeof Edit.Type

interface Change {
  readonly key: string
  readonly value: Option.Option<string>
}

const set = (key: string, value: unknown): Change => ({
  key,
  value: Option.some(typeof value === 'string' ? value : JSON.stringify(value)),
})
const clear = (key: string): Change => ({ key, value: Option.none() })

const changeOf = (edit: Edit, nowMs: number): Change =>
  Edit.match(edit, {
    Follow: ({ origin, name }) =>
      set(followKey(origin), { name, followedAt: nowMs }),
    Unfollow: ({ origin }) => clear(followKey(origin)),
    Save: ({ origin, songId, title, artist }) =>
      set(saveKey(origin, songId), { title, artist, savedAt: nowMs }),
    Unsave: ({ origin, songId }) => clear(saveKey(origin, songId)),
    Collect: ({ ref, title, artist, trackCount, seenTakes }) =>
      set(tapeKey(ref), {
        title,
        artist,
        trackCount,
        collectedAt: nowMs,
        // NOTE: Evolution tapes always carry the list, even empty, so an
        // empty list (no takes yet) reads differently from an older app's
        // missing one.
        ...(isEvolutionRef(ref) || Array.isReadonlyArrayNonEmpty(seenTakes)
          ? { seenTakes }
          : {}),
      }),
    SeeTakes: ({ tape, seenTakes }) =>
      set(tapeKey(tape.ref), {
        title: tape.title,
        artist: tape.artist,
        trackCount: tape.trackCount,
        collectedAt: tape.collectedAt,
        seenTakes,
      }),
    Uncollect: ({ ref }) => clear(tapeKey(ref)),
    PutMix: ({ mixId, code }) => set(mixKey(mixId), { code, updatedAt: nowMs }),
    DeleteMix: ({ mixId }) => clear(mixKey(mixId)),
    SetPref: ({ name, value }) => set(prefKey(name), value),
    MarkPrefNow: ({ name }) => set(prefKey(name), String(nowMs)),
  })

// Stamps edits with this device's clock and adds them to the shelf and the
// outbox. Each edit gets its own, later stamp, so a batch keeps its order.
export const applyEdits = (
  state: DeviceState,
  edits: ReadonlyArray<Edit>,
  nowMs: number,
): { readonly state: DeviceState; readonly ops: ReadonlyArray<Op> } => {
  const start = latestStamp([...state.ops, ...state.pending])
  const stamped = Array.reduce(
    edits,
    { at: start, ops: Array.empty<Op>() },
    (acc, edit) => {
      const at = Hlc.tick(acc.at, nowMs)
      const { key, value } = changeOf(edit, nowMs)
      return {
        at,
        ops: [...acc.ops, { at, device: state.deviceId, key, value }],
      }
    },
  )
  return {
    state: {
      ...state,
      ops: merge([...state.ops, ...stamped.ops]),
      pending: state.locker === null ? [] : [...state.pending, ...stamped.ops],
    },
    ops: stamped.ops,
  }
}
