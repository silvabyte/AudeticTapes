// The Android shell's native audio plugin (android/app/src/main/java/link/
// audetic/tapes/audio/). Not present in browsers or the iOS shell, which
// play through the WebView instead.

import {
  Capacitor,
  type PluginListenerHandle,
  registerPlugin,
} from '@capacitor/core'

export interface NativeAudioEvent {
  readonly type:
    | 'time'
    | 'seeked'
    | 'playing'
    | 'waiting'
    | 'paused'
    | 'ended'
    | 'error'
    | 'remotePlay'
    | 'remotePause'
    | 'remoteNext'
    | 'remotePrevious'
    | 'remoteSeek'
  readonly positionMs?: number
  readonly durationMs?: number
}

export interface LoadOptions {
  readonly src: string
  readonly title: string
  readonly artist: string
  readonly album: string
  readonly durationMs: number
  readonly hasPrevious: boolean
  readonly hasNext: boolean
}

// play() rejects with this code when the player has no song: Android
// stopped its service to free memory while the song was paused.
export const NOTHING_LOADED = 'NOTHING_LOADED'

export interface TapesAudioPlugin {
  load(options: LoadOptions): Promise<void>
  play(): Promise<void>
  pause(): Promise<void>
  seek(options: { positionMs: number }): Promise<void>
  stop(): Promise<void>
  addListener(
    eventName: 'audio',
    listener: (event: NativeAudioEvent) => void,
  ): Promise<PluginListenerHandle>

  // OFFLINE: copies of artists' audio in the app's private files.
  download(options: { url: string }): Promise<{ bytes: number }>
  // Also stops a download of `url` that is still under way.
  removeDownload(options: { url: string }): Promise<void>
  // Deletes every saved file that isn't the copy of one of `keep`.
  sweepDownloads(options: { keep: ReadonlyArray<string> }): Promise<void>
  hasDownload(options: { url: string }): Promise<{ present: boolean }>
}

const PLUGIN_NAME = 'TapesAudio'

export const TapesAudio = registerPlugin<TapesAudioPlugin>(PLUGIN_NAME)

export const hasNativeAudio = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(PLUGIN_NAME)
