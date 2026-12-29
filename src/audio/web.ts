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
    isLoadPending: false,
    listeners: new Set<(event: AudioEvent) => void>(),
  }

  const emit = (event: AudioEvent): void =>
    state.listeners.forEach(listener => listener(event))

  // The catalog's length is the truth; the browser's refines it only when
  // the catalog has none.
  const durationMs = (): number =>
    state.knownDurationMs > 0 ? state.knownDurationMs : finiteMs(audio.duration)

  const publishPosition = (): void => {
    const duration = durationMs()
    if (!hasMediaSession() || duration <= 0) {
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
    ['durationchange', reportTime],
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
    ['ended', () => emit({ _tag: 'Ended' })],
    ['error', () => emit({ _tag: 'Failed' })],
  ]

  const attach = (): (() => void) => {
    Array.forEach(elementEvents, ([event, listener]) =>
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
      Array.forEach(elementEvents, ([event, listener]) =>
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

  // NOTE: Songs without a saved copy start in the same task as the tap. A
  // saved one waits on IndexedDB for its Blob, then plays unless a newer load
  // or a stop came first (its object URL is then let go) or the fan paused.
  const loadSaved = async (src: string, generation: number): Promise<void> => {
    const maybeBlob = await offlineBlob(src)
    if (generation !== state.generation) {
      return
    }
    state.isLoadPending = false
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
      releaseObjectUrl()
      publishNowPlaying(nowPlaying)
      if (hasSavedCopy(src)) {
        state.isLoadPending = true
        return loadSaved(src, state.generation)
      }
      state.isLoadPending = false
      audio.src = src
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
      if (audio.paused) {
        emit({ _tag: 'Paused' })
      } else {
        audio.pause()
      }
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
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      releaseObjectUrl()
      if (hasMediaSession()) {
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
