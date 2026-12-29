// The Shelf: everything a fan keeps, as an op log. Each op sets or clears one
// key; merging keeps the newest op per key (ties broken by device id), so
// any two devices that have seen the same ops agree on the same shelf, in
// whatever order the ops arrived, however many times. The shelf is small
// (kilobytes), so no CRDT library is needed. The same log is what the Locker
// encrypts and syncs.

import { Array, HashMap, Option, Order, Schema, pipe } from 'effect'

import * as Hlc from './hlc'
import { TapeRef } from './tapeRef'

// OP

export const Op = Schema.Struct({
  at: Schema.String,
  device: Schema.String,
  key: Schema.String,
  // None takes the key off the shelf (a tombstone, kept so it syncs).
  value: Schema.OptionFromNullOr(Schema.String),
})
export type Op = typeof Op.Type

// The op log as JSON text: what the device stores and the Locker encrypts.
export const OpsJson = Schema.fromJsonString(Schema.Array(Op))
export const encodeOps = Schema.encodeSync(OpsJson)
export const decodeOps = Schema.decodeUnknownOption(OpsJson)

export const isNewer = (a: Op, b: Op): boolean =>
  a.at > b.at || (a.at === b.at && a.device > b.device)

const somes = <A, B>(
  items: ReadonlyArray<A>,
  toMaybe: (item: A) => Option.Option<B>,
): Array<B> => Array.getSomes(Array.map(items, toMaybe))

// The newest op per key, sorted by key.
export const merge = (ops: ReadonlyArray<Op>): ReadonlyArray<Op> =>
  pipe(
    Array.reduce(ops, HashMap.empty<string, Op>(), (latest, op) =>
      Option.match(HashMap.get(latest, op.key), {
        onNone: () => HashMap.set(latest, op.key, op),
        onSome: current =>
          isNewer(op, current) ? HashMap.set(latest, op.key, op) : latest,
      }),
    ),
    HashMap.toValues,
    Array.sort(Order.mapInput(Order.String, (op: Op) => op.key)),
  )

export const latestStamp = (ops: ReadonlyArray<Op>): Hlc.Hlc =>
  Array.reduce(ops, Hlc.ZERO, (latest, op) => Hlc.max(latest, op.at))

// KEYS

export const followKey = (origin: string): string => `follow ${origin}`
export const saveKey = (origin: string, songId: string): string =>
  `save ${origin} ${songId}`
export const tapeKey = (ref: TapeRef): string => `tape ${ref}`
export const mixKey = (mixId: string): string => `mix ${mixId}`
export const prefKey = (name: string): string => `pref ${name}`
// An Evolution tape's takes the fan has seen since collecting it. Its own
// key, not the tape's, so marking the Inbox read on one device can't bring
// back a tape removed on another.
export const seenKey = (ref: TapeRef): string => `seen ${ref}`

// VALUES: JSON, so a newer app can add fields an older one ignores.

export const FollowValue = Schema.Struct({
  name: Schema.String,
  followedAt: Schema.Number,
})
export type FollowValue = typeof FollowValue.Type

export const SaveValue = Schema.Struct({
  title: Schema.String,
  artist: Schema.String,
  savedAt: Schema.Number,
})
export type SaveValue = typeof SaveValue.Type

// A snapshot of what a tape looked like when collected, so the shelf renders
// offline and while an artist's site is down.
export const TapeValue = Schema.Struct({
  title: Schema.String,
  artist: Schema.String,
  trackCount: Schema.Number,
  collectedAt: Schema.Number,
  // Evolution tapes: the takes shared when it was collected, so the Inbox can
  // say which takes came later. Absent from other tapes and older apps.
  seenTakes: Schema.optionalKey(Schema.Array(Schema.String)),
})
export type TapeValue = typeof TapeValue.Type

export const SeenValue = Schema.Struct({
  takes: Schema.Array(Schema.String),
})
export type SeenValue = typeof SeenValue.Type

export const MixValue = Schema.Struct({
  // The mix code (see ./mix.ts): the whole mix, ready to share.
  code: Schema.String,
  updatedAt: Schema.Number,
})
export type MixValue = typeof MixValue.Type

// SHELF

export const Follow = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
  followedAt: Schema.Number,
})
export type Follow = typeof Follow.Type

export const Saved = Schema.Struct({
  origin: Schema.String,
  songId: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  savedAt: Schema.Number,
})
export type Saved = typeof Saved.Type

export const Collected = Schema.Struct({
  ref: TapeRef,
  title: Schema.String,
  artist: Schema.String,
  trackCount: Schema.Number,
  collectedAt: Schema.Number,
  seenTakes: Schema.Array(Schema.String),
  // Whether the app that collected it remembered the takes it saw (even
  // none). Tapes collected by older apps can't tell new takes from old.
  tracksTakes: Schema.Boolean,
})
export type Collected = typeof Collected.Type

export const OwnMix = Schema.Struct({
  mixId: Schema.String,
  code: Schema.String,
  updatedAt: Schema.Number,
})
export type OwnMix = typeof OwnMix.Type

export interface Shelf {
  readonly following: ReadonlyArray<Follow>
  readonly library: ReadonlyArray<Saved>
  readonly tapes: ReadonlyArray<Collected>
  readonly mixes: ReadonlyArray<OwnMix>
  readonly prefs: ReadonlyMap<string, string>
}

const decodeFollow = Schema.decodeUnknownOption(
  Schema.fromJsonString(FollowValue),
)
const decodeSave = Schema.decodeUnknownOption(Schema.fromJsonString(SaveValue))
const decodeTape = Schema.decodeUnknownOption(Schema.fromJsonString(TapeValue))
const decodeMix = Schema.decodeUnknownOption(Schema.fromJsonString(MixValue))
const decodeSeen = Schema.decodeUnknownOption(Schema.fromJsonString(SeenValue))
const decodeTapeRef = Schema.decodeUnknownOption(TapeRef)

const splitKey = (key: string): readonly [string, string] => {
  const space = key.indexOf(' ')
  return space < 0 ? [key, ''] : [key.slice(0, space), key.slice(space + 1)]
}

const newestFirst = <A>(field: (a: A) => number): Order.Order<A> =>
  Order.flip(Order.mapInput(Order.Number, field))

// The fan's shelf as the app shows it. Ops whose key or value this version
// can't read are skipped, not failed, so newer devices can add kinds.
export const shelfOf = (ops: ReadonlyArray<Op>): Shelf => {
  const live = somes(merge(ops), op =>
    Option.map(op.value, value => [op.key, value] as const),
  )
  const parsed = (kind: string) =>
    somes(live, ([key, value]) => {
      const [keyKind, rest] = splitKey(key)
      return keyKind === kind
        ? Option.some([rest, value] as const)
        : Option.none()
    })

  // Seen takes only grow, so a tape's are those it was collected with plus
  // any marked seen later.
  const seen = new Map(
    somes(parsed('seen'), ([ref, value]) =>
      Option.map(decodeSeen(value), ({ takes }) => [ref, takes] as const),
    ),
  )

  return {
    following: Array.sort(
      somes(parsed('follow'), ([origin, value]) =>
        Option.map(decodeFollow(value), follow => ({ origin, ...follow })),
      ),
      newestFirst((follow: Follow) => follow.followedAt),
    ),
    library: Array.sort(
      somes(parsed('save'), ([rest, value]) => {
        const [origin, songId] = splitKey(rest)
        return Option.map(decodeSave(value), save => ({
          origin,
          songId,
          ...save,
        }))
      }),
      newestFirst((saved: Saved) => saved.savedAt),
    ),
    tapes: Array.sort(
      somes(parsed('tape'), ([ref, value]) =>
        Option.flatMap(decodeTapeRef(ref), tapeRef =>
          Option.map(decodeTape(value), tape => ({
            ref: tapeRef,
            title: tape.title,
            artist: tape.artist,
            trackCount: tape.trackCount,
            collectedAt: tape.collectedAt,
            seenTakes: Array.dedupe([
              ...(tape.seenTakes ?? []),
              ...(seen.get(ref) ?? []),
            ]),
            tracksTakes: tape.seenTakes !== undefined || seen.has(ref),
          })),
        ),
      ),
      newestFirst((tape: Collected) => tape.collectedAt),
    ),
    mixes: Array.sort(
      somes(parsed('mix'), ([mixId, value]) =>
        Option.map(decodeMix(value), mix => ({ mixId, ...mix })),
      ),
      newestFirst((mix: OwnMix) => mix.updatedAt),
    ),
    prefs: new Map(parsed('pref')),
  }
}

export const isFollowing = (shelf: Shelf, origin: string): boolean =>
  Array.some(shelf.following, follow => follow.origin === origin)

export const isSaved = (
  shelf: Shelf,
  origin: string,
  songId: string,
): boolean =>
  Array.some(
    shelf.library,
    saved => saved.origin === origin && saved.songId === songId,
  )

export const isCollected = (shelf: Shelf, ref: TapeRef): boolean =>
  Array.some(shelf.tapes, tape => tape.ref === ref)

export const itemCount = (shelf: Shelf): number =>
  shelf.following.length +
  shelf.library.length +
  shelf.tapes.length +
  shelf.mixes.length
