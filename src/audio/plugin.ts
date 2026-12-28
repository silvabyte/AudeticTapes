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

export interface TapesAudioPlugin {
  load(options: {
    src: string
    title: string
    artist: string
    album: string
    durationMs: number
    hasPrevious: boolean
    hasNext: boolean
  }): Promise<void>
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
  removeDownload(options: { url: string }): Promise<void>
  hasDownload(options: { url: string }): Promise<{ present: boolean }>
}

const PLUGIN_NAME = 'TapesAudio'

export const TapesAudio = registerPlugin<TapesAudioPlugin>(PLUGIN_NAME)

export const hasNativeAudio = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.isPluginAvailable(PLUGIN_NAME)
