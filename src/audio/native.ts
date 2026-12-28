// The player's sound in the Android shell: the native TapesAudio plugin
// (Media3 ExoPlayer in a media session service). The plugin plays saved
// copies from the app's files by itself.

import { Option } from 'effect'

import { type PluginListenerHandle } from '@capacitor/core'

import { type AudioEvent, type AudioOutput } from './output'
import { type NativeAudioEvent, TapesAudio } from './plugin'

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

export const makeNativeOutput = (): AudioOutput => ({
  kind: 'Native',
  load: (src, nowPlaying, transport) =>
    TapesAudio.load({
      src,
      title: nowPlaying.title,
      artist: nowPlaying.artist,
      album: nowPlaying.album,
      durationMs: nowPlaying.knownDurationMs,
      hasPrevious: transport.hasPrevious,
      hasNext: transport.hasNext,
    }),
  resume: () => TapesAudio.play(),
  pause: () => {
    TapesAudio.pause().catch(ignore)
  },
  seek: positionMs => {
    TapesAudio.seek({ positionMs }).catch(ignore)
  },
  stop: () => {
    TapesAudio.stop().catch(ignore)
  },
  listen: emit => {
    const handle = { current: Option.none<PluginListenerHandle>() }
    const isActive = { current: true }
    TapesAudio.addListener('audio', event =>
      Option.map(toAudioEvent(event), emit),
    ).then(added => {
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
})
