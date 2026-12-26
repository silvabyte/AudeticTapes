// What a collected tape points at. An artist's tapes are named by the site's
// origin and the album or song they hold; a mixtape by its mix code. The ref
// is the tape's key on the shelf, so it never changes once written.

import { Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

import { normalizeOrigin } from './origin'

export const TapeRef = Schema.String.pipe(Schema.brand('TapeRef'))
export type TapeRef = typeof TapeRef.Type

export const Tape = defineTaggedUnion({
  // An album's released tracks. A teaser on it lights up the day it drops.
  Album: { origin: Schema.String, albumId: Schema.String },
  // One song (a single).
  Song: { origin: Schema.String, songId: Schema.String },
  // TK 01 → TK n of one song: the takes the artist shared (Takes v0.5).
  Evolution: { origin: Schema.String, songId: Schema.String },
  // A fan's mix, across artists. The code holds the whole mix.
  Mix: { code: Schema.String },
})
export type Tape = typeof Tape.Type

const MIX_PREFIX = 'mix:'
const ARTIST_REF = /^(https?:\/\/[^/]+)\/(album|song|evolution)\/(.+)$/

export const toRef = (tape: Tape): TapeRef =>
  TapeRef.make(
    Tape.match(tape, {
      Album: ({ origin, albumId }) =>
        `${origin}/album/${encodeURIComponent(albumId)}`,
      Song: ({ origin, songId }) =>
        `${origin}/song/${encodeURIComponent(songId)}`,
      Evolution: ({ origin, songId }) =>
        `${origin}/evolution/${encodeURIComponent(songId)}`,
      Mix: ({ code }) => `${MIX_PREFIX}${code}`,
    }),
  )

const decodeComponent = Option.liftThrowable(decodeURIComponent)

export const parseRef = (ref: string): Option.Option<Tape> => {
  if (ref.startsWith(MIX_PREFIX)) {
    const code = ref.slice(MIX_PREFIX.length)
    return code === '' ? Option.none() : Option.some(Tape.Mix({ code }))
  }
  const match = ARTIST_REF.exec(ref)
  if (match === null) {
    return Option.none()
  }
  const [, rawOrigin = '', kind, rawId = ''] = match
  return Option.map(
    Option.all({
      origin: normalizeOrigin(rawOrigin),
      id: decodeComponent(rawId),
    }),
    ({ origin, id }): Tape =>
      kind === 'album'
        ? Tape.Album({ origin, albumId: id })
        : kind === 'song'
          ? Tape.Song({ origin, songId: id })
          : Tape.Evolution({ origin, songId: id }),
  )
}

export const originOf = (tape: Tape): Option.Option<string> =>
  Tape.match(tape, {
    Album: ({ origin }) => Option.some(origin),
    Song: ({ origin }) => Option.some(origin),
    Evolution: ({ origin }) => Option.some(origin),
    Mix: () => Option.none(),
  })
