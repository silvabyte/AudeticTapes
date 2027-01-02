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
import { connectTo } from '../idb'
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

const transact = connectTo(DATABASE_NAME, [AUDIO_STORE, TAPE_STORE])

const read = <A>(
  name: string,
  make: (objects: IDBObjectStore) => IDBRequest<A>,
): Promise<A> =>
  transact(
    name,
    'readonly',
    transaction =>
      new Promise((resolve, reject) => {
        const pending = make(transaction.objectStore(name))
        pending.onsuccess = () => resolve(pending.result)
        pending.onerror = () => reject(pending.error)
      }),
  )

const OUT_OF_ROOM =
  'This device is out of room for saved songs. Remove a saved tape to make space.'

// A change that counts only once it's on disk: a request's success comes
// before its transaction commits, and a commit can still fail (a browser out
// of storage aborts it).
const write = (
  name: string,
  change: (objects: IDBObjectStore) => void,
): Promise<void> =>
  transact(
    name,
    'readwrite',
    transaction =>
      new Promise((resolve, reject) => {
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

// Resolves whether each URL's audio is still here. When that can't be
// checked, the saved tape is taken at its word.
type IsAudioHere = (url: string) => Promise<boolean>

const learnSavedUrls = (): Promise<IsAudioHere> =>
  read(AUDIO_STORE, audio => audio.getAllKeys()).then(
    (keys): IsAudioHere => {
      keys.forEach(key => {
        if (typeof key === 'string') {
          savedUrls.add(key)
        }
      })
      return url => Promise.resolve(hasSavedCopy(url))
    },
    (): IsAudioHere => () => Promise.resolve(true),
  )

const isFileHere: IsAudioHere = url =>
  TapesAudio.hasDownload({ url }).then(
    ({ present }) => present,
    () => true,
  )

// TAPES

// Audio no saved tape lists: the app was closed in the middle of a save or
// a removal, or a tape was saved again after its songs changed. Nothing
// shows it and nothing could remove it, so it is deleted when the app
// starts.
const sweepWeb = (kept: ReadonlySet<string>): Promise<void> =>
  write(AUDIO_STORE, audio => {
    Array.fromIterable(savedUrls)
      .filter(url => !kept.has(url) && !asked.has(url))
      .forEach(url => {
        savedUrls.delete(url)
        audio.delete(url)
      })
  })

// NOTE: A sweep that fails leaves things as they were; the next start tries
// again.
const sweep = async (kept: ReadonlySet<string>): Promise<void> => {
  try {
    await (hasNativeAudio()
      ? TapesAudio.sweepDownloads({ keep: [...kept, ...asked] })
      : sweepWeb(kept))
  } catch {
    return
  }
}

// The sweep goes by the saved tapes as they were read, and a save can begin
// before that reading is done: its tape isn't in the list yet. Two things
// keep the sweep from ever taking a song a save needs. Every URL a save has
// asked for since the app started is left alone, whether or not a tape lists
// it yet; and a save that begins while a sweep is under way waits for it, so
// it never counts on a leftover copy the sweep is about to delete.
const asked = new Set<string>()
const boot = { swept: Promise.resolve() }

// The saved tapes. One whose audio is missing (a phone restored from a
// backup gets the list but not the songs) counts as unfinished, so the fan
// can save it again instead of finding out with no signal.
export const listTapes = async (): Promise<ReadonlyArray<OfflineTape>> => {
  const [records, isAudioHere] = await Promise.all([
    read(TAPE_STORE, tapes => tapes.getAll()),
    hasNativeAudio() ? isFileHere : learnSavedUrls(),
  ])
  const tapes = Array.getSomes(Array.map(records, decodeTape))
  // NOTE: Only when every record could be read: a tape this version can't
  // read (one a newer version wrote) still owns its audio.
  if (tapes.length === records.length) {
    boot.swept = sweep(
      new Set(
        Array.flatMap(tapes, tape =>
          Array.map(tape.tracks, track => track.src),
        ),
      ),
    )
  }
  return Promise.all(
    Array.map(tapes, async (tape): Promise<OfflineTape> => {
      const found = await Promise.all(
        Array.map(tape.tracks, track => isAudioHere(track.src)),
      )
      return {
        ...tape,
        isComplete: tape.isComplete && !Array.contains(found, false),
      }
    }),
  )
}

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

// NOTE: A browser doesn't say whether a request failed for want of a signal
// or because the site is older than Open Doors (no CORS), so this covers both.
const UNREACHABLE =
  'Couldn’t reach the artist’s site. Check your connection and try again. Sites older than Audetic Takes v0.4 can’t be saved from.'
const CONNECTION_LOST =
  'The connection dropped. Check your connection and try again.'

// A site that answers a missing song with a page (its own "not found", a
// captive portal) must not have that saved as the song.
const isPage = (response: Response): boolean =>
  /^(text\/|application\/json)/i.test(
    response.headers.get('content-type') ?? '',
  )

const fetchAudio = (url: string, signal: AbortSignal): Promise<Blob> =>
  fetch(url, {
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal,
  }).then(
    response =>
      response.ok && isPage(response)
        ? Promise.reject(new Error('The artist’s site didn’t send a song.'))
        : response.ok
          ? response.blob().catch(() => {
              throw new Error(CONNECTION_LOST)
            })
          : Promise.reject(
              new Error(
                response.status === 404 || response.status === 403
                  ? 'A song on this tape isn’t public any more.'
                  : `The artist’s site answered ${response.status}.`,
              ),
            ),
    () => Promise.reject(new Error(UNREACHABLE)),
  )

const saveInDatabase = async (
  url: string,
  savedAt: number,
  signal: AbortSignal,
): Promise<number> => {
  const existing = await offlineBlob(url)
  if (Option.isSome(existing)) {
    savedUrls.add(url)
    return existing.value.size
  }
  const blob = await fetchAudio(url, signal)
  signal.throwIfAborted()
  const record: AudioRecord = { blob, savedAt }
  await write(AUDIO_STORE, audio => audio.put(record, url))
  savedUrls.add(url)
  return blob.size
}

// The saves under way, by URL. Two tapes saving the same song share one
// download, and removing a song stops the download it is still waiting on.
interface Saving {
  readonly stop: AbortController
  readonly done: Promise<number>
}

const saving = new Map<string, Saving>()

// The removals under way, by URL. A save of a song that is being removed
// (another tape asked for it in that moment) starts once the removal is
// done: started sooner, it could find the copy that is about to go and call
// the song saved.
const removing = new Map<string, Promise<void>>()

// Downloads one song (or take) for offline listening. Returns its size.
export const saveAudio = (url: string, savedAt: number): Promise<number> => {
  asked.add(url)
  const underWay = saving.get(url)
  if (underWay !== undefined) {
    return underWay.done
  }
  const stop = new AbortController()
  const done = Promise.all([boot.swept, removing.get(url)])
    .then(() =>
      hasNativeAudio()
        ? TapesAudio.download({ url }).then(({ bytes }) => bytes)
        : saveInDatabase(url, savedAt, stop.signal),
    )
    .finally(() => {
      if (saving.get(url)?.stop === stop) {
        saving.delete(url)
      }
    })
  saving.set(url, { stop, done })
  return done
}

// Removes the fan's copy of `url`. A download of it still under way (the fan
// cancelled the save) is stopped first, so it neither goes on using the
// artist's site and the fan's data for a song nobody wants, nor lands after
// the removal.
const removeNow = async (url: string): Promise<void> => {
  // NOTE: The Android plugin stops its own download and removes the file
  // after it.
  if (hasNativeAudio()) {
    return TapesAudio.removeDownload({ url })
  }
  const underWay = saving.get(url)
  if (underWay !== undefined) {
    underWay.stop.abort()
    await underWay.done.catch(() => undefined)
  }
  return write(AUDIO_STORE, audio => {
    savedUrls.delete(url)
    audio.delete(url)
  })
}

export const removeAudio = (url: string): Promise<void> => {
  const removal = removeNow(url)
  // NOTE: Also when it fails: saves must never wait on a removal for good.
  const settled = removal.then(
    () => undefined,
    () => undefined,
  )
  removing.set(url, settled)
  void settled.then(() => {
    if (removing.get(url) === settled) {
      removing.delete(url)
    }
  })
  return removal
}

// The fan's copy of `url` as a Blob, when this device has one. The web
// player plays it through an object URL; the Android player reads its own
// files and never asks.
export const offlineBlob = (url: string): Promise<Option.Option<Blob>> =>
  read(AUDIO_STORE, audio => audio.get(url)).then(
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
