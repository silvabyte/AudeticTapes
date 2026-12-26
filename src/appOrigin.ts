// Where Tapes lives. In a browser, wherever it was loaded from (so a local
// dev server talks to its own relay). In the native shells the page is served
// from the app bundle, so shared links and the relay use the public site.

import { DEFAULT_TAPES_URL } from '@audetic/open-doors'
import { Capacitor } from '@capacitor/core'

export const isNativeShell: boolean = Capacitor.isNativePlatform()

export const tapesUrl: string = isNativeShell
  ? DEFAULT_TAPES_URL
  : globalThis.location.origin

export const relayUrl: string = tapesUrl
