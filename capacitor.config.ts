import type { CapacitorConfig } from '@capacitor/cli'

// The native shells (Android and iOS) around the same Foldkit app the web
// serves. On iOS audio plays through the WebView's <audio> with Media Session
// for the lock screen: the Phase 0 spike found that this keeps playing in the
// background and while locked. Android plays natively (src/audio/native.ts).
//
// NOTE: The WebView keeps the default `localhost` hostname. Setting it to
// tapes.audetic.link would make the shell answer that host's requests from
// its bundled files, hiding the real Locker relay; the app calls the relay
// at its absolute https://tapes.audetic.link address instead.
const config: CapacitorConfig = {
  appId: 'link.audetic.tapes',
  appName: 'Audetic Tapes',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
  },
  ios: {
    contentInset: 'never',
  },
}

export default config
