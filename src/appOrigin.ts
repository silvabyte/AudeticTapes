// Where Tapes lives. In a browser, wherever it was loaded from (so a local
// dev server talks to its own relay). In the native shells the page is served
// from the app bundle, so shared links and the relay use the public site.

import { DEFAULT_TAPES_URL, isPrivateNetworkUrl } from '@audetic/open-doors'
import { Capacitor } from '@capacitor/core'

export const isNativeShell: boolean = Capacitor.isNativePlatform()

export const tapesUrl: string = isNativeShell
  ? DEFAULT_TAPES_URL
  : globalThis.location.origin

export const relayUrl: string = tapesUrl

// Tapes served from this machine or a private network (alchemy dev, vite
// preview, the e2e run). Only then does it read friends on such hosts.
export const isPrivateTapes: boolean =
  !isNativeShell && isPrivateNetworkUrl(tapesUrl)
