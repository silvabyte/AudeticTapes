// Links that open the native shells: a mix (/m#…), a collect link from an
// artist's site (/c?site=…) or a Locker pairing link (/locker#pair=…) on
// tapes.audetic.link. Android App Links and iOS universal links hand them to
// the app; this turns them into a route inside it. In browsers the address
// bar does that already, so none of this runs there.

import { Effect, Option, Queue, Stream } from 'effect'

import { DEFAULT_TAPES_URL } from '@audetic/open-doors'
import { App } from '@capacitor/app'

// The in-app path (with query and fragment) for a link to Tapes, or None for
// anything else.
export const appPathOf = (href: string): Option.Option<string> => {
  try {
    const url = new URL(href)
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
