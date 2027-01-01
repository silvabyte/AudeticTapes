// The player's sound in a browser, the installed PWA and the iOS shell: one
// <audio> element plus the Media Session API for lock-screen, notification
// and headset controls.

import { Array, Option } from 'effect'

import { hasSavedCopy, offlineBlob } from '../offline/store'
import {
  type AudioEvent,
  type AudioOutput,
  type NowPlaying,
  type Transport,
} from './output'

const ARTWORK = [
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
]

const hasMediaSession = (): boolean =>
  typeof navigator !== 'undefined' && 'mediaSession' in navigator

const MEDIA_SESSION_ACTIONS: ReadonlyArray<MediaSessionAction> = [
  'play',
  'pause',
  'nexttrack',
  'previoustrack',
  'seekto',
]

const setActionHandler = (
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null,
): void => {
  try {
    navigator.mediaSession.setActionHandler(action, handler)
  } catch {
    // NOTE: Browsers throw for actions they don't support (older Safari
    // has no seekto). The others still work.
  }
}

const finiteMs = (seconds: number): number =>
  Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0

// One second of silence, as a WAV file (8 kHz, mono, 8-bit).
const silence = (): Blob => {
  const sampleRate = 8000
  const sampleCount = sampleRate
  const bytes = new Uint8Array(44 + sampleCount).fill(0x80, 44)
  const header = new DataView(bytes.buffer)
  const ascii = (offset: number, text: string): void =>
    [...text].forEach((character, index) =>
      header.setUint8(offset + index, character.charCodeAt(0)),
    )
  ascii(0, 'RIFF')
  header.setUint32(4, 36 + sampleCount, true)
  ascii(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, sampleRate, true)
  header.setUint32(28, sampleRate, true)
  header.setUint16(32, 1, true)
  header.setUint16(34, 8, true)
  ascii(36, 'data')
  header.setUint32(40, sampleCount, true)
  return new Blob([bytes], { type: 'audio/wav' })
}

export const makeWebOutput = (): AudioOutput => {
  const audio = new Audio()
  // NOTE: Metadata only: Tapes never prefetches whole songs, which keeps
  // artists' free-plan request budgets for actual listening. No
  // crossOrigin: plain media playback needs no CORS, so even sites older
  // than Open Doors play.
  audio.preload = 'metadata'

  const noTransport: Transport = { hasPrevious: false, hasNext: false }
  const state = {
    knownDurationMs: 0,
    transport: noTransport,
    objectUrl: Option.none<string>(),
    // NOTE: Bumped by every load and stop. A load that waited on a saved copy
    // checks it afterwards, so a newer load or a stop always wins.
    generation: 0,
    // Whether the fan still wants the pending load to play.
    playWanted: false,
    // A saved copy is on its way from IndexedDB. Until it arrives the
    // element holds no song (or the silence below), and what it reports
    // isn't about the song the player is waiting for.
    isLoadPending: false,
    // Whether this element has started sound yet. Safari only lets it start
    // from inside a tap until it has.
    hasPlayed: false,
    silenceUrl: Option.none<string>(),
    listeners: new Set<(event: AudioEvent) => void>(),
  }

  const emit = (event: AudioEvent): void =>
    state.listeners.forEach(listener => listener(event))

  // The catalog's length is the truth; the browser's refines it only when
  // the catalog has none.
  const durationMs = (): number =>
    state.knownDurationMs > 0 ? state.knownDurationMs : finiteMs(audio.duration)

  // NOTE: With no length to show, the lock screen is told so; otherwise it
  // would keep the last song's length and progress under the new title.
  const clearPosition = (): void => {
    if (!hasMediaSession()) {
      return
    }
    try {
      navigator.mediaSession.setPositionState()
    } catch {
      // NOTE: Older browsers only take a full state.
    }
  }

  const publishPosition = (): void => {
    if (!hasMediaSession()) {
      return
    }
    const duration = durationMs()
    if (duration <= 0) {
      clearPosition()
      return
    }
    try {
      navigator.mediaSession.setPositionState({
        duration: duration / 1000,
        position: Math.min(audio.currentTime, duration / 1000),
        playbackRate: audio.playbackRate || 1,
      })
    } catch {
      // NOTE: Throws when position and duration briefly disagree mid-seek.
    }
  }

  const publishTransport = (): void => {
    if (!hasMediaSession()) {
      return
    }
    setActionHandler(
      'nexttrack',
      state.transport.hasNext ? () => emit({ _tag: 'RemoteNext' }) : null,
    )
    setActionHandler('previoustrack', () => emit({ _tag: 'RemotePrevious' }))
  }

  const releaseObjectUrl = (): void => {
    Option.map(state.objectUrl, url => URL.revokeObjectURL(url))
    state.objectUrl = Option.none()
  }

  const reportTime = (): void => {
    emit({
      _tag: 'Time',
      positionMs: audio.currentTime * 1000,
      durationMs: finiteMs(audio.duration),
    })
  }

  const elementEvents: ReadonlyArray<readonly [string, () => void]> = [
    ['timeupdate', reportTime],
    ['loadedmetadata', reportTime],
    [
      'durationchange',
      () => {
        publishPosition()
        reportTime()
      },
    ],
    [
      'seeked',
      () => {
        publishPosition()
        emit({ _tag: 'Seeked' })
      },
    ],
    [
      'playing',
      () => {
        if (hasMediaSession()) {
          navigator.mediaSession.playbackState = 'playing'
        }
        publishPosition()
        emit({ _tag: 'Playing' })
      },
    ],
    [
      'pause',
      () => {
        if (hasMediaSession()) {
          navigator.mediaSession.playbackState = 'paused'
        }
        publishPosition()
        emit({ _tag: 'Paused' })
      },
    ],
    ['waiting', () => emit({ _tag: 'Waiting' })],
    ['ended', () => emit({ _tag: 'Ended' })],
    ['error', () => emit({ _tag: 'Failed' })],
  ]

  // What the element reports while a saved copy is still on its way is left
  // over from the song before (or is the silence), so it isn't passed on: an
  // old song's `ended` would otherwise skip the one just asked for.
  const elementListeners = Array.map(
    elementEvents,
    ([event, listener]): readonly [string, () => void] => [
      event,
      () => {
        if (event === 'playing') {
          state.hasPlayed = true
        }
        if (!state.isLoadPending) {
          listener()
        }
      },
    ],
  )

  const attach = (): (() => void) => {
    Array.forEach(elementListeners, ([event, listener]) =>
      audio.addEventListener(event, listener),
    )
    if (hasMediaSession()) {
      setActionHandler('play', () => emit({ _tag: 'RemotePlay' }))
      setActionHandler('pause', () => emit({ _tag: 'RemotePause' }))
      setActionHandler('seekto', details =>
        emit({
          _tag: 'RemoteSeek',
          positionMs: (details.seekTime ?? 0) * 1000,
        }),
      )
      publishTransport()
    }
    return () => {
      Array.forEach(elementListeners, ([event, listener]) =>
        audio.removeEventListener(event, listener),
      )
      if (hasMediaSession()) {
        Array.forEach(MEDIA_SESSION_ACTIONS, action =>
          setActionHandler(action, null),
        )
      }
    }
  }

  const detach = { run: Option.none<() => void>() }

  const publishNowPlaying = (nowPlaying: NowPlaying): void => {
    if (hasMediaSession()) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: nowPlaying.title,
        artist: nowPlaying.artist,
        album: nowPlaying.album,
        artwork: ARTWORK,
      })
      publishTransport()
    }
  }

  // NOTE: The browser rejects a pending play() with AbortError when a pause, a
  // stop or a newer load cuts it short. That's the fan changing their mind,
  // not a song that can't be played. A failure left over from an older load
  // doesn't count either.
  const play = (): Promise<void> => {
    const { generation } = state
    return audio.play().catch((error: unknown) => {
      const isInterrupted =
        error instanceof DOMException && error.name === 'AbortError'
      if (!isInterrupted && generation === state.generation) {
        throw error
      }
    })
  }

  const empty = (): void => {
    audio.pause()
    audio.loop = false
    audio.removeAttribute('src')
    audio.load()
  }

  // NOTE: Safari lets an element start sound only from inside a tap, until
  // it has played once. A saved copy arrives from IndexedDB after the tap is
  // over, so an element that hasn't played yet starts on silence within the
  // tap and is handed the song when it arrives. Looping, so the silence
  // never ends by itself.
  const holdTheTap = (): void => {
    if (Option.isNone(state.silenceUrl)) {
      state.silenceUrl = Option.some(URL.createObjectURL(silence()))
    }
    audio.loop = true
    audio.src = Option.getOrElse(state.silenceUrl, () => '')
    audio.play().catch(() => undefined)
  }

  // NOTE: Songs without a saved copy start in the same task as the tap. A
  // saved one waits on IndexedDB for its Blob, then plays unless a newer load
  // or a stop came first (its object URL is then let go) or the fan paused.
  // The song before stops at once rather than playing on through the wait.
  const loadSaved = async (src: string, generation: number): Promise<void> => {
    // NOTE: An element that has played is only paused, not emptied: it keeps
    // its hold on the phone's audio while the copy arrives, which a locked
    // iPhone needs to move on to the next song.
    if (state.hasPlayed) {
      audio.pause()
    } else {
      holdTheTap()
    }
    releaseObjectUrl()
    const maybeBlob = await offlineBlob(src)
    if (generation !== state.generation) {
      return
    }
    state.isLoadPending = false
    audio.loop = false
    audio.src = Option.match(maybeBlob, {
      onNone: () => src,
      onSome: blob => {
        const url = URL.createObjectURL(blob)
        state.objectUrl = Option.some(url)
        return url
      },
    })
    return state.playWanted ? play() : undefined
  }

  return {
    kind: 'Web',
    load: (src: string, nowPlaying: NowPlaying, transport: Transport) => {
      state.generation += 1
      state.knownDurationMs = nowPlaying.knownDurationMs
      state.transport = transport
      state.playWanted = true
      publishNowPlaying(nowPlaying)
      clearPosition()
      if (hasSavedCopy(src)) {
        state.isLoadPending = true
        return loadSaved(src, state.generation)
      }
      state.isLoadPending = false
      audio.loop = false
      audio.src = src
      releaseObjectUrl()
      return play()
    },
    resume: () => {
      state.playWanted = true
      return state.isLoadPending ? Promise.resolve() : play()
    },
    pause: () => {
      state.playWanted = false
      // NOTE: An element that isn't playing yet (a saved copy still on its
      // way from IndexedDB) fires no pause event, so say it here or the
      // player waits in Loading for good.
      if (state.isLoadPending || audio.paused) {
        emit({ _tag: 'Paused' })
      }
      audio.pause()
    },
    seek: (positionMs: number) => {
      audio.currentTime = positionMs / 1000
      // NOTE: Before the song's metadata is in, the browser keeps this as
      // where to start and may never fire `seeked`; without this the seek
      // bar would wait for it through the whole song.
      if (audio.readyState === HTMLMediaElement.HAVE_NOTHING) {
        emit({ _tag: 'Seeked' })
      }
    },
    stop: () => {
      state.generation += 1
      state.playWanted = false
      state.isLoadPending = false
      empty()
      releaseObjectUrl()
      if (hasMediaSession()) {
        clearPosition()
        navigator.mediaSession.metadata = null
        navigator.mediaSession.playbackState = 'none'
      }
    },
    listen: (listener: (event: AudioEvent) => void) => {
      state.listeners.add(listener)
      if (state.listeners.size === 1) {
        detach.run = Option.some(attach())
      }
      return () => {
        state.listeners.delete(listener)
        if (state.listeners.size === 0) {
          Option.map(detach.run, run => run())
          detach.run = Option.none()
        }
      }
    },
  }
}
