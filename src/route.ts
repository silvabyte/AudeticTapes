import { Option, Schema, pipe } from 'effect'
import { Route } from 'foldkit'
import { defineRouteUnion, literal, slash } from 'foldkit/route'
import { type Url } from 'foldkit/url'

import { collectPath } from '@audetic/open-doors'

export const AppRoute = defineRouteUnion({
  Shelf: {},
  Following: {},
  Library: {},
  Inbox: {},
  Explore: {},
  Mixes: {},
  // An artist's site. Collect links from Takes (/c?site=&song=) land here;
  // with &tape=evolution (Takes v0.5), on that song's Evolution tape.
  Collect: {
    site: Schema.String,
    song: Schema.Option(Schema.String),
    tape: Schema.Option(Schema.String),
  },
  Site: { site: Schema.String, song: Schema.Option(Schema.String) },
  Tape: { ref: Schema.String },
  // A mix link. The mix itself rides in the URL fragment (/m#<code>).
  MixLink: {},
  MixEditor: { maybeMixId: Schema.Option(Schema.String) },
  // Pairing links carry the Locker secret in the fragment (/locker#pair=).
  Locker: {},
  NotFound: { path: Schema.String },
})
export type AppRoute = typeof AppRoute.Type

export const shelfRouter = pipe(Route.root, Route.mapTo(AppRoute.Shelf))

export const followingRouter = pipe(
  literal('following'),
  Route.mapTo(AppRoute.Following),
)

export const libraryRouter = pipe(
  literal('library'),
  Route.mapTo(AppRoute.Library),
)

export const inboxRouter = pipe(literal('inbox'), Route.mapTo(AppRoute.Inbox))

export const exploreRouter = pipe(
  literal('explore'),
  Route.mapTo(AppRoute.Explore),
)

export const mixesRouter = pipe(literal('mixes'), Route.mapTo(AppRoute.Mixes))

const SiteQuery = Schema.Struct({
  site: Schema.String,
  song: Schema.OptionFromOptionalKey(Schema.String),
})

const CollectQuery = Schema.Struct({
  site: Schema.String,
  song: Schema.OptionFromOptionalKey(Schema.String),
  tape: Schema.OptionFromOptionalKey(Schema.String),
})

export const collectRouter = pipe(
  literal(collectPath.slice(1)),
  Route.query(CollectQuery),
  Route.mapTo(AppRoute.Collect),
)

export const siteRouter = pipe(
  literal('site'),
  Route.query(SiteQuery),
  Route.mapTo(AppRoute.Site),
)

export const tapeRouter = pipe(
  literal('tape'),
  Route.query(Schema.Struct({ ref: Schema.String })),
  Route.mapTo(AppRoute.Tape),
)

export const mixLinkRouter = pipe(literal('m'), Route.mapTo(AppRoute.MixLink))

export const mixEditorRouter = pipe(
  literal('mixes'),
  slash(literal('edit')),
  Route.query(
    Schema.Struct({ maybeMixId: Schema.OptionFromOptionalKey(Schema.String) }),
  ),
  Route.mapTo(AppRoute.MixEditor),
)

export const lockerRouter = pipe(
  literal('locker'),
  Route.mapTo(AppRoute.Locker),
)

const routeParser = Route.oneOf(
  followingRouter,
  libraryRouter,
  inboxRouter,
  exploreRouter,
  mixEditorRouter,
  mixesRouter,
  collectRouter,
  siteRouter,
  tapeRouter,
  mixLinkRouter,
  lockerRouter,
  shelfRouter,
)

export const urlToAppRoute = Route.parseUrlWithFallback(
  routeParser,
  AppRoute.NotFound,
)

// NOTE: The fragment never reaches a server, which is why mix codes and
// pairing secrets ride there. Routes read paths and queries; the root reads
// the fragment from the URL itself.
export const fragmentOf = (url: Url): string =>
  Option.getOrElse(url.hash, () => '').replace(/^#/, '')

export const mixLinkHref = (code: string): string =>
  `${mixLinkRouter()}#${code}`

export const siteHref = (
  site: string,
  song: Option.Option<string> = Option.none(),
): string => siteRouter({ site, song })

export const tapeHref = (ref: string): string => tapeRouter({ ref })
