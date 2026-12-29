// Tapes a fan saved for offline listening, on this device only. Downloads are
// per tape, explicit and never automatic: every byte is one the fan asked
// for, which also keeps artists' free-plan request budgets for listening.
//
// Two kinds of record:
//   - the saved tape (title, artist and its play queue), so the tape opens
//     and plays with no connection even when the artist's catalog can't be
//     read; always kept in IndexedDB;
//   - the audio itself, keyed by its URL on the artist's site: in IndexedDB
//     in browsers and the iOS shell, in the app's private files on Android
//     (where the native player reads it).
//
// Saved tapes never sync through the Locker: what fits on a phone is the
// phone's business.

import { Array, Option, Schema } from 'effect'

import { TapesAudio, hasNativeAudio } from '../audio/plugin'
import { type Track } from '../track'

// MODEL

const StoredTrack = Schema.Struct({
  src: Schema.String,
  origin: Schema.String,
  songId: Schema.String,
  title: Schema.String,
  detail: Schema.String,
  durationMs: Schema.NullOr(Schema.Number),
})

const StoredTape = Schema.Struct({
  ref: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  tracks: Schema.Array(StoredTrack),
  bytes: Schema.Number,
  savedAt: Schema.Number,
  // False while its songs are still being saved, so a save the app was
  // closed in the middle of shows up again (to retry or remove) instead of
  // leaving songs on the device that nothing lists. Absent means complete.
  isComplete: Schema.optionalKey(Schema.Boolean),
})

const decodeStoredTape = Schema.decodeUnknownOption(
  Schema.fromJsonString(StoredTape),
)
const encodeStoredTape = Schema.encodeSync(Schema.fromJsonString(StoredTape))

export interface OfflineTape {
  readonly ref: string
  readonly title: string
  readonly artist: string
  readonly tracks: ReadonlyArray<Track>
  readonly bytes: number
  readonly savedAt: number
  readonly isComplete: boolean
}

export const encodeTape = (tape: OfflineTape): string =>
  encodeStoredTape({
    ...tape,
    tracks: Array.map(tape.tracks, track => ({
      src: track.src,
      origin: track.origin,
      songId: track.songId,
      title: track.title,
      detail: track.detail,
      durationMs: Option.getOrNull(track.maybeDurationMs),
    })),
  })

export const decodeTape = (text: unknown): Option.Option<OfflineTape> =>
  Option.map(decodeStoredTape(text), stored => ({
    ...stored,
    isComplete: stored.isComplete ?? true,
    tracks: Array.map(stored.tracks, ({ durationMs, ...track }) => ({
      ...track,
      maybeDurationMs: Option.fromNullishOr(durationMs),
    })),
  }))

// INDEXEDDB

const DATABASE_NAME = 'audetic-tapes-offline'
const AUDIO_STORE = 'audio'
const TAPE_STORE = 'tapes'

const request = <A>(make: () => IDBRequest<A>): Promise<A> =>
  new Promise((resolve, reject) => {
    const pending = make()
    pending.onsuccess = () => resolve(pending.result)
    pending.onerror = () => reject(pending.error)
  })

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser can’t keep songs offline.'))
      return
    }
    const opening = indexedDB.open(DATABASE_NAME, 1)
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore(AUDIO_STORE)
      opening.result.createObjectStore(TAPE_STORE)
    }
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(opening.error)
  })

const database = { opening: Option.none<Promise<IDBDatabase>>() }

const db = (): Promise<IDBDatabase> =>
  Option.getOrElse(database.opening, () => {
    const opening = openDatabase()
    database.opening = Option.some(opening)
    opening.catch(() => {
      database.opening = Option.none()
    })
    return opening
  })

const store = (name: string, mode: IDBTransactionMode) =>
  db().then(open => open.transaction(name, mode).objectStore(name))

const OUT_OF_ROOM =
  'This device is out of room for saved songs. Remove a saved tape to make space.'

// A change that counts only once it's on disk: a request's success comes
// before its transaction commits, and a commit can still fail (a browser out
// of storage aborts it).
const write = (
  name: string,
  change: (objects: IDBObjectStore) => void,
): Promise<void> =>
  db().then(
    open =>
      new Promise((resolve, reject) => {
        const transaction = open.transaction(name, 'readwrite')
        transaction.oncomplete = () => resolve()
        // NOTE: Every failure ends in abort, a failed request's included
        // (its error bubbles first, before transaction.error is set).
        transaction.onabort = () => {
          const error = transaction.error
          reject(
            error?.name === 'QuotaExceededError'
              ? new Error(OUT_OF_ROOM)
              : (error ?? new Error('This device couldn’t save that.')),
          )
        }
        change(transaction.objectStore(name))
      }),
  )

// NOTE: Which URLs this browser has a copy of, known synchronously, so the
// web player only waits on IndexedDB for songs that are saved. Waiting first
// on every ▶ would lose the tap that lets Safari start audio. Filled when the
// shelf lists its saved tapes at boot, and kept current by save and remove.
const savedUrls = new Set<string>()

export const hasSavedCopy = (url: string): boolean => savedUrls.has(url)

const learnSavedUrls = (): Promise<void> =>
  store(AUDIO_STORE, 'readonly')
    .then(audio => request(() => audio.getAllKeys()))
    .then(keys =>
      keys.forEach(key => {
        if (typeof key === 'string') {
          savedUrls.add(key)
        }
      }),
    )
    .catch(() => undefined)

// TAPES

export const listTapes = (): Promise<ReadonlyArray<OfflineTape>> =>
  Promise.all([
    store(TAPE_STORE, 'readonly').then(tapes => request(() => tapes.getAll())),
    hasNativeAudio() ? Promise.resolve() : learnSavedUrls(),
  ]).then(([records]) => Array.getSomes(Array.map(records, decodeTape)))

export const putTape = (tape: OfflineTape): Promise<void> =>
  write(TAPE_STORE, tapes => tapes.put(encodeTape(tape), tape.ref))

export const deleteTape = (ref: string): Promise<void> =>
  write(TAPE_STORE, tapes => tapes.delete(ref))

// AUDIO

interface AudioRecord {
  readonly blob: Blob
  readonly savedAt: number
}

const isAudioRecord = (value: unknown): value is AudioRecord =>
  typeof value === 'object' &&
  value !== null &&
  'blob' in value &&
  value.blob instanceof Blob

const CORS_HINT =
  'This artist’s site doesn’t let apps save its songs yet. It needs Audetic Takes v0.4 or later.'

const fetchAudio = (url: string): Promise<Blob> =>
  fetch(url, {
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  }).then(
    response =>
      response.ok
        ? response.blob()
        : Promise.reject(
            new Error(
              response.status === 404 || response.status === 403
                ? 'A song on this tape isn’t public any more.'
                : `The artist’s site answered ${response.status}.`,
            ),
          ),
    () => Promise.reject(new Error(CORS_HINT)),
  )

const saveInDatabase = async (
  url: string,
  savedAt: number,
): Promise<number> => {
  const existing = await offlineBlob(url)
  if (Option.isSome(existing)) {
    savedUrls.add(url)
    return existing.value.size
  }
  const blob = await fetchAudio(url)
  const record: AudioRecord = { blob, savedAt }
  await write(AUDIO_STORE, audio => audio.put(record, url))
  savedUrls.add(url)
  return blob.size
}

// Downloads one song (or take) for offline listening. Returns its size.
export const saveAudio = (url: string, savedAt: number): Promise<number> =>
  hasNativeAudio()
    ? TapesAudio.download({ url }).then(({ bytes }) => bytes)
    : saveInDatabase(url, savedAt)

export const removeAudio = (url: string): Promise<void> =>
  hasNativeAudio()
    ? TapesAudio.removeDownload({ url })
    : write(AUDIO_STORE, audio => {
        savedUrls.delete(url)
        audio.delete(url)
      })

// The fan's copy of `url` as a Blob, when this device has one. The web
// player plays it through an object URL; the Android player reads its own
// files and never asks.
export const offlineBlob = (url: string): Promise<Option.Option<Blob>> =>
  store(AUDIO_STORE, 'readonly')
    .then(audio => request(() => audio.get(url)))
    .then(
      (record: unknown) =>
        isAudioRecord(record) ? Option.some(record.blob) : Option.none(),
      () => Option.none(),
    )

// Asks the browser not to clear saved songs under storage pressure. A
// refusal changes nothing: they stay until the browser needs the room.
export const requestPersistence = (): Promise<boolean> =>
  typeof navigator.storage?.persist === 'function'
    ? navigator.storage.persist().catch(() => false)
    : Promise.resolve(false)
