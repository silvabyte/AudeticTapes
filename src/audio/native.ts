// The player's sound in the Android shell: the native TapesAudio plugin
// (Media3 ExoPlayer in a media session service). The plugin plays saved
// copies from the app's files by itself.

import { Option } from 'effect'

import { type PluginListenerHandle } from '@capacitor/core'

import { type AudioEvent, type AudioOutput } from './output'
import {
  type LoadOptions,
  NOTHING_LOADED,
  type NativeAudioEvent,
  TapesAudio,
} from './plugin'

const fromNative: {
  readonly [Type in NativeAudioEvent['type']]: (
    event: NativeAudioEvent,
  ) => AudioEvent
} = {
  time: event => ({
    _tag: 'Time',
    positionMs: event.positionMs ?? 0,
    durationMs: event.durationMs ?? 0,
  }),
  seeked: () => ({ _tag: 'Seeked' }),
  playing: () => ({ _tag: 'Playing' }),
  waiting: () => ({ _tag: 'Waiting' }),
  paused: () => ({ _tag: 'Paused' }),
  ended: () => ({ _tag: 'Ended' }),
  error: () => ({ _tag: 'Failed' }),
  remotePlay: () => ({ _tag: 'RemotePlay' }),
  remotePause: () => ({ _tag: 'RemotePause' }),
  remoteNext: () => ({ _tag: 'RemoteNext' }),
  remotePrevious: () => ({ _tag: 'RemotePrevious' }),
  remoteSeek: event => ({
    _tag: 'RemoteSeek',
    positionMs: event.positionMs ?? 0,
  }),
}

// NOTE: A newer plugin may send event types this app doesn't know; they're
// skipped.
const toAudioEvent = (event: NativeAudioEvent): Option.Option<AudioEvent> =>
  Option.map(
    Option.fromNullishOr(
      Object.hasOwn(fromNative, event.type) ? fromNative[event.type] : null,
    ),
    convert => convert(event),
  )

const ignore = (): void => undefined

const isNothingLoaded = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === NOTHING_LOADED

export const makeNativeOutput = (): AudioOutput => {
  // NOTE: The song last loaded and how far it got, so ▶ can load it again
  // where it was if Android stopped the player's service while it was
  // paused. The player's update logic never needs to know.
  const last = {
    maybeLoad: Option.none<LoadOptions>(),
    positionMs: 0,
  }

  const reload = (error: unknown): Promise<void> =>
    Option.match(last.maybeLoad, {
      onNone: () => Promise.reject(error),
      onSome: options => {
        const { positionMs } = last
        return TapesAudio.load(options).then(() =>
          positionMs > 0 ? TapesAudio.seek({ positionMs }) : undefined,
        )
      },
    })

  return {
    kind: 'Native',
    load: (src, nowPlaying, transport) => {
      const options: LoadOptions = {
        src,
        title: nowPlaying.title,
        artist: nowPlaying.artist,
        album: nowPlaying.album,
        durationMs: nowPlaying.knownDurationMs,
        hasPrevious: transport.hasPrevious,
        hasNext: transport.hasNext,
      }
      last.maybeLoad = Option.some(options)
      last.positionMs = 0
      return TapesAudio.load(options)
    },
    resume: () =>
      TapesAudio.play().catch((error: unknown) =>
        isNothingLoaded(error) ? reload(error) : Promise.reject(error),
      ),
    pause: () => {
      TapesAudio.pause().catch(ignore)
    },
    seek: positionMs => {
      last.positionMs = positionMs
      TapesAudio.seek({ positionMs }).catch(ignore)
    },
    stop: () => {
      last.maybeLoad = Option.none()
      TapesAudio.stop().catch(ignore)
    },
    listen: emit => {
      const handle = { current: Option.none<PluginListenerHandle>() }
      const isActive = { current: true }
      TapesAudio.addListener('audio', event => {
        if (event.type === 'time' && event.positionMs !== undefined) {
          last.positionMs = event.positionMs
        }
        Option.map(toAudioEvent(event), emit)
      }).then(added => {
        if (isActive.current) {
          handle.current = Option.some(added)
        } else {
          void added.remove()
        }
      }, ignore)
      return () => {
        isActive.current = false
        Option.map(handle.current, added => added.remove())
      }
    },
  }
}
