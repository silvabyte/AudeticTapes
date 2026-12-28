// Evolution (Takes v0.5): the demo takes behind a released song that the
// artist chose to share, TK 01 → TK n. A site lists them in its public
// catalog, on each playable track, as `evolution: [{ takeId, number, … }]`.
//
// Read leniently, on purpose. Sites older than v0.5 send no `evolution`
// field at all, and a newer site may add fields or name one differently
// while the contract settles: a take Tapes can't make sense of is skipped,
// never a reason to fail the whole catalog.

import { Array, Option, Order, Schema, pipe } from 'effect'

export const EvolutionTake = Schema.Struct({
  takeId: Schema.String,
  // TK 01, TK 02, … as the artist's studio numbers them.
  number: Schema.Number,
  maybeRecordedAt: Schema.Option(Schema.Number),
  maybeDurationMs: Schema.Option(Schema.Number),
  // The artist's public note on this take. Take labels stay private.
  maybeLinerNote: Schema.Option(Schema.String),
  isPrimary: Schema.Boolean,
  // When the artist shared it in the Evolution, if the site says.
  maybeSharedAt: Schema.Option(Schema.Number),
})
export type EvolutionTake = typeof EvolutionTake.Type

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' &&
  value !== null &&
  !globalThis.Array.isArray(value)

const field = (
  record: Readonly<Record<string, unknown>>,
  names: ReadonlyArray<string>,
): unknown =>
  Option.getOrUndefined(
    Array.findFirst(
      Array.map(names, name => record[name]),
      value => value !== undefined && value !== null,
    ),
  )

const finiteNumber = (value: unknown): Option.Option<number> =>
  typeof value === 'number' && Number.isFinite(value)
    ? Option.some(value)
    : Option.none()

const nonEmptyText = (value: unknown): Option.Option<string> =>
  typeof value === 'string' && value.trim() !== ''
    ? Option.some(value.trim())
    : Option.none()

const readTake = (
  value: unknown,
  position: number,
  primaryTakeId: Option.Option<string>,
): Option.Option<EvolutionTake> => {
  if (!isRecord(value)) {
    return Option.none()
  }
  return Option.map(nonEmptyText(field(value, ['takeId', 'id'])), takeId => ({
    takeId,
    number: Option.getOrElse(
      Option.filter(
        finiteNumber(field(value, ['number', 'takeNumber'])),
        number => number > 0,
      ),
      () => position + 1,
    ),
    maybeRecordedAt: finiteNumber(
      field(value, ['recordedAt', 'maybeRecordedAt', 'createdAt']),
    ),
    maybeDurationMs: Option.filter(
      finiteNumber(field(value, ['maybeDurationMs', 'durationMs'])),
      durationMs => durationMs > 0,
    ),
    maybeLinerNote: nonEmptyText(field(value, ['maybeLinerNote', 'linerNote'])),
    isPrimary:
      typeof value['isPrimary'] === 'boolean'
        ? value['isPrimary']
        : Option.contains(primaryTakeId, takeId),
    maybeSharedAt: finiteNumber(field(value, ['maybeSharedAt', 'sharedAt'])),
  }))
}

const byNumber = Order.combine(
  Order.mapInput(Order.Number, (take: EvolutionTake) => take.number),
  Order.mapInput(Order.String, (take: EvolutionTake) => take.takeId),
)

// The shared takes of one catalog track (its wire JSON), TK 01 first. Empty
// when the site shares none, or predates Evolution.
export const readTrackEvolution = (
  track: unknown,
): ReadonlyArray<EvolutionTake> => {
  if (!isRecord(track) || !globalThis.Array.isArray(track['evolution'])) {
    return []
  }
  const primaryTakeId = nonEmptyText(track['takeId'])
  const entries: ReadonlyArray<unknown> = track['evolution']
  return pipe(
    Array.getSomes(
      Array.map(entries, (entry, position) =>
        readTake(entry, position, primaryTakeId),
      ),
    ),
    Array.dedupeWith((a, b) => a.takeId === b.takeId),
    Array.sort(byNumber),
  )
}

const tracksOf = (json: unknown): ReadonlyArray<unknown> => {
  if (!isRecord(json)) {
    return []
  }
  const albums: ReadonlyArray<unknown> = globalThis.Array.isArray(
    json['albums'],
  )
    ? json['albums']
    : []
  const albumTracks = Array.flatMap(albums, album =>
    isRecord(album) && globalThis.Array.isArray(album['tracks'])
      ? album['tracks']
      : [],
  )
  const singles: ReadonlyArray<unknown> = globalThis.Array.isArray(
    json['singles'],
  )
    ? json['singles']
    : []
  return [...albumTracks, ...singles]
}

// Every song's shared takes in a catalog's wire JSON, by song id. Songs
// without any are left out.
export const readCatalogEvolution = (
  json: unknown,
): ReadonlyMap<string, ReadonlyArray<EvolutionTake>> =>
  new Map(
    Array.getSomes(
      Array.map(tracksOf(json), track => {
        const songId = isRecord(track)
          ? nonEmptyText(track['songId'])
          : Option.none()
        const takes = readTrackEvolution(track)
        return Array.isReadonlyArrayNonEmpty(takes)
          ? Option.map(songId, id => [id, takes] as const)
          : Option.none()
      }),
    ),
  )

export const takeLabel = (take: EvolutionTake): string =>
  `TK ${String(take.number).padStart(2, '0')}`
