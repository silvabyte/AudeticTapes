import { Schema } from 'effect'

// One song (or one Evolution take) in a play queue.
//
// NOTE: Audio always streams straight from the artist's own Takes site
// (Open Doors gives public takes CORS and range support), or plays from a
// copy the fan saved on this device. Tapes never hosts or proxies it.
export const Track = Schema.Struct({
  // Absolute URL on the artist's site. Also the key of an offline copy.
  src: Schema.String,
  origin: Schema.String,
  songId: Schema.String,
  title: Schema.String,
  detail: Schema.String,
  maybeDurationMs: Schema.Option(Schema.Number),
})
export type Track = typeof Track.Type

// Whether two queue entries are the same recording. Evolution tapes hold
// several takes of one song, so the song alone doesn't say.
export const isSameRecording = (a: Track, b: Track): boolean => a.src === b.src
