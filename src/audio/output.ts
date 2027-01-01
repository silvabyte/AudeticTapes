// Where the player's sound comes out. The player's update logic only ever
// talks to this interface, through the AudioOutput resource, so the same
// queue, seek bar and lock-screen behaviour run on every platform:
//
//   - web.ts: an <audio> element plus the Media Session API. Browsers, the
//     installed PWA and the iOS shell (the Phase 0 spike found WKWebView
//     keeps playing in the background and while locked, with lock-screen
//     controls).
//   - native.ts: the Android shell's TapesAudio plugin (Media3 ExoPlayer in a
//     media session service), which gives a real media notification,
//     lock-screen and headset controls, audio focus, and playback that
//     survives the app being in the background.

import { ManagedResource } from 'foldkit'

export interface NowPlaying {
  readonly title: string
  readonly artist: string
  readonly album: string
  // The length the artist's catalog gives, when it gives one. Browsers can't
  // always tell (older WebM takes carry none).
  readonly knownDurationMs: number
}

export interface Transport {
  readonly hasPrevious: boolean
  readonly hasNext: boolean
}

export type AudioEvent =
  | {
      readonly _tag: 'Time'
      readonly positionMs: number
      readonly durationMs: number
    }
  | { readonly _tag: 'Seeked' }
  | { readonly _tag: 'Playing' }
  // The song ran out of what has arrived (a slow or lost connection) and
  // waits for more. `Playing` follows when it goes on.
  | { readonly _tag: 'Waiting' }
  | { readonly _tag: 'Paused' }
  | { readonly _tag: 'Ended' }
  | { readonly _tag: 'Failed' }
  // Lock screen, notification, headset or car controls.
  | { readonly _tag: 'RemotePlay' }
  | { readonly _tag: 'RemotePause' }
  | { readonly _tag: 'RemoteNext' }
  | { readonly _tag: 'RemotePrevious' }
  | { readonly _tag: 'RemoteSeek'; readonly positionMs: number }

export interface AudioOutput {
  readonly kind: 'Web' | 'Native'
  // Starts playing `src` (an artist's audio URL). Plays the fan's offline
  // copy instead when this device has one. Rejects when playback can't
  // start; a NotAllowedError means the platform wants a tap first.
  readonly load: (
    src: string,
    nowPlaying: NowPlaying,
    transport: Transport,
  ) => Promise<void>
  readonly resume: () => Promise<void>
  readonly pause: () => void
  readonly seek: (positionMs: number) => void
  readonly stop: () => void
  // Unsubscribes when the returned function is called.
  readonly listen: (emit: (event: AudioEvent) => void) => () => void
}

export const AudioOutput = ManagedResource.tag<AudioOutput>()('AudioOutput')
export type AudioOutputService = ManagedResource.ServiceOf<typeof AudioOutput>
