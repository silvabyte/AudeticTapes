// Links that open the native shells: a mix (/m#…), a collect link from an
// artist's site (/c?site=…) or a Locker pairing link (/locker#pair=…) on
// tapes.audetic.link. Android App Links and iOS universal links hand them to
// the app; this turns them into a route inside it. In browsers the address
// bar does that already, so none of this runs there.

import { Effect, Option, Queue, Stream } from 'effect'

import { DEFAULT_TAPES_URL } from '@audetic/open-doors'
import { App } from '@capacitor/app'

// The app's own URL scheme, for opening a screen without a verified
// universal link: the iOS Simulator and builds signed without the Apple
// team, `adb shell am start`, and the iOS CI screenshots.
// audetic-tapes://explore opens /explore; audetic-tapes://c?site=… a site.
export const APP_SCHEME = 'audetic-tapes:'

// Always one leading slash: `audetic-tapes:/explore` has no host, and a
// path starting `//` would name another origin.
const schemePath = (url: URL): string =>
  `/${url.host}${url.pathname}`
    .replace(/^\/+/, '/')
    .replace(/\/+$/, '')
    .replace(/^$/, '/') + `${url.search}${url.hash}`

// The in-app path (with query and fragment) for a link to Tapes, or None for
// anything else.
export const appPathOf = (href: string): Option.Option<string> => {
  try {
    const url = new URL(href)
    if (url.protocol === APP_SCHEME) {
      return Option.some(schemePath(url))
    }
    return url.origin === new URL(DEFAULT_TAPES_URL).origin
      ? Option.some(`${url.pathname}${url.search}${url.hash}`)
      : Option.none()
  } catch {
    return Option.none()
  }
}

// The link that launched the app, if one did.
export const launchUrl: Effect.Effect<Option.Option<string>> =
  Effect.tryPromise(() => App.getLaunchUrl()).pipe(
    Effect.map(launched => Option.fromNullishOr(launched?.url)),
    Effect.orElseSucceed(() => Option.none<string>()),
  )

// Links opened while the app is running.
export const openedUrls: Stream.Stream<string> = Stream.callback<string>(
  queue =>
    Effect.acquireRelease(
      Effect.promise(() =>
        App.addListener('appUrlOpen', event =>
          Queue.offerUnsafe(queue, event.url),
        ),
      ),
      handle => Effect.promise(() => handle.remove()),
    ).pipe(Effect.flatMap(() => Effect.never)),
)
