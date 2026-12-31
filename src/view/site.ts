// An artist's site, read through Open Doors: follow them, collect albums and
// singles as tapes, save songs. Collect links from Takes (/c?site=&song=)
// land here with that song picked out.

import { Array, Option, Record } from 'effect'
import { Html, HtmlBuilder } from 'foldkit/html'

import {
  albumQueue,
  albumTape,
  evolutionTape,
  siteQueue,
  songTape,
} from '../derive'
import { formatDuration, indexLabel, plural } from '../format'
import { Message } from '../message'
import { followingRouter, siteHref, tapeHref } from '../route'
import { hostOf } from '../shared/origin'
import { isCollected, isFollowing, isSaved } from '../shared/shelf'
import {
  type Site,
  type SiteAlbum,
  type SiteTrack,
  findTrack,
  hasEvolution,
  isPlayable,
  joinUrl,
} from '../site'
import {
  deckView,
  dockView,
  emptyView,
  externalLink,
  heartButton,
  sectionTitle,
  siteDataView,
} from '../ui'
import { type PageModel, isSongPlaying, viewContext } from './context'

type H = HtmlBuilder<Message>

const collectButton = (
  model: PageModel,
  snapshot: ReturnType<typeof albumTape>,
  label: string,
  h: H,
): Html => {
  const { shelf } = viewContext(model)
  return isCollected(shelf, snapshot.ref)
    ? h.a(
        [h.Href(tapeHref(snapshot.ref)), h.Class('chip text-go')],
        ['✓ On your shelf'],
      )
    : h.button(
        [
          h.Type('button'),
          h.Class('chip text-ink hover:text-signal'),
          h.OnClick(Message.ClickedCollectTape(snapshot)),
        ],
        [label],
      )
}

// The way into a song's Evolution tape: the takes behind it, TK 01 onwards.
const evolutionChip = (site: Site, track: SiteTrack, h: H): Html =>
  h.a(
    [
      h.Href(tapeHref(evolutionTape(site, track).ref)),
      h.Class('chip tap shrink-0 text-signal-ink hover:bg-signal/10'),
      h.Title(
        `${plural(track.evolution.length, 'take', 'takes')} of ${track.title}, as the artist shared them`,
      ),
      h.AriaLabel(
        `EVO ${track.evolution.length}: the Evolution of ${track.title}, ${plural(track.evolution.length, 'take', 'takes')}`,
      ),
    ],
    [`EVO ${track.evolution.length}`],
  )

const trackRow = (
  model: PageModel,
  site: Site,
  track: SiteTrack,
  index: number,
  queue: ReturnType<typeof siteQueue>,
  maybeLinkedSongId: Option.Option<string>,
  trailing: Html,
  h: H,
): Html => {
  const { shelf } = viewContext(model)
  const isLinked = Option.contains(maybeLinkedSongId, track.songId)
  const saved = isSaved(shelf, site.origin, track.songId)
  const startIndex = Array.findFirstIndex(
    queue,
    item => item.songId === track.songId,
  )
  const isNowPlaying = isSongPlaying(model, site.origin, track.songId)
  return h.keyed('li')(
    track.songId,
    [
      h.Class(
        `-mx-2 flex items-center gap-1 rounded-md px-2 ${isLinked ? 'bg-signal/10 ring-1 ring-signal/40' : ''}`,
      ),
    ],
    [
      isPlayable(track)
        ? h.button(
            [
              h.Type('button'),
              h.Class(
                'group flex min-w-0 flex-1 items-center gap-3 py-2 text-left',
              ),
              ...(isLinked ? [h.AriaCurrent('true')] : []),
              h.OnClick(
                Message.ClickedPlay({
                  queue,
                  startIndex: Option.getOrElse(startIndex, () => 0),
                }),
              ),
            ],
            [
              h.span(
                [
                  h.Class(
                    `w-6 font-mono text-xs ${isNowPlaying ? 'text-signal' : 'text-ink-faint group-hover:text-signal'}`,
                  ),
                  h.AriaHidden(true),
                ],
                [isNowPlaying ? '▶' : indexLabel(index)],
              ),
              isNowPlaying
                ? h.span([h.Class('sr-only')], ['Now playing: '])
                : h.empty,
              h.span(
                [h.Class('flex-1 truncate group-hover:text-signal')],
                [track.title],
              ),
              h.span(
                [h.Class('font-mono text-xs text-ink-faint')],
                [
                  Option.match(track.maybeDurationMs, {
                    onNone: () => '',
                    onSome: formatDuration,
                  }),
                ],
              ),
            ],
          )
        : h.div(
            [
              h.Class(
                'flex min-w-0 flex-1 items-center gap-3 py-2 text-ink-faint',
              ),
              h.AriaDisabled(true),
            ],
            [
              h.span([h.Class('w-6 font-mono text-xs')], [indexLabel(index)]),
              h.span([h.Class('flex-1 truncate')], [track.title]),
              h.span([h.Class('chip')], ['Soon']),
            ],
          ),
      hasEvolution(track) ? evolutionChip(site, track, h) : h.empty,
      trailing,
      isPlayable(track)
        ? heartButton(
            saved,
            track.title,
            saved
              ? Message.ClickedUnsaveSong({
                  origin: site.origin,
                  songId: track.songId,
                })
              : Message.ClickedSaveSong({
                  origin: site.origin,
                  songId: track.songId,
                  title: track.title,
                  artist: site.name,
                }),
            h,
          )
        : h.span([h.Class('size-10 shrink-0')]),
    ],
  )
}

const albumSection = (
  model: PageModel,
  site: Site,
  album: SiteAlbum,
  maybeLinkedSongId: Option.Option<string>,
  h: H,
): Html => {
  const queue = albumQueue(site, album)
  return h.keyed('section')(
    album.albumId,
    [h.Class('panel mt-4 px-3 pt-2 pb-1')],
    [
      h.div(
        [h.Class('flex items-center gap-2 py-1')],
        [
          h.h2(
            [h.Class('marker min-w-0 flex-1 truncate text-lg')],
            [album.title],
          ),
          collectButton(model, albumTape(site, album), '+ Collect tape', h),
        ],
      ),
      h.ol(
        [h.Class('divide-y divide-paper-dark/60')],
        Array.map(album.tracks, (track, index) =>
          trackRow(
            model,
            site,
            track,
            index,
            queue,
            maybeLinkedSongId,
            h.empty,
            h,
          ),
        ),
      ),
    ],
  )
}

const linkedSongCard = (
  model: PageModel,
  site: Site,
  songId: string,
  h: H,
): Html => {
  const { shelf } = viewContext(model)
  return Option.match(findTrack(site, songId), {
    onNone: () =>
      h.p(
        [h.Class('panel mt-4 px-3 py-2 text-sm text-ink-soft')],
        ['That song isn’t public on this site (yet).'],
      ),
    onSome: track =>
      h.div(
        [h.Class('panel mt-4 flex items-center gap-3 px-3 py-3')],
        [
          h.div(
            [h.Class('min-w-0 flex-1')],
            [
              h.p(
                [h.Class('label')],
                [isPlayable(track) ? 'Shared with you' : 'Coming soon'],
              ),
              h.p([h.Class('marker truncate text-xl')], [track.title]),
            ],
          ),
          hasEvolution(track)
            ? collectButton(
                model,
                evolutionTape(site, track),
                `+ Evolution · ${plural(track.evolution.length, 'take', 'takes')}`,
                h,
              )
            : h.empty,
          isPlayable(track)
            ? h.button(
                [
                  h.Type('button'),
                  h.Class(
                    `key ${isSaved(shelf, site.origin, songId) ? '' : 'key-signal'}`,
                  ),
                  h.OnClick(
                    isSaved(shelf, site.origin, songId)
                      ? Message.ClickedUnsaveSong({
                          origin: site.origin,
                          songId,
                        })
                      : Message.ClickedSaveSong({
                          origin: site.origin,
                          songId,
                          title: track.title,
                          artist: site.name,
                        }),
                  ),
                ],
                [isSaved(shelf, site.origin, songId) ? '♥ Saved' : '♡ Save'],
              )
            : h.empty,
        ],
      ),
  })
}

const siteBody = (
  model: PageModel,
  site: Site,
  maybeLinkedSongId: Option.Option<string>,
  h: H,
): Html => {
  const queue = siteQueue(site)
  const singlesQueue = Array.filter(queue, track =>
    Array.some(site.singles, single => single.songId === track.songId),
  )
  return h.div(
    [],
    [
      Option.match(maybeLinkedSongId, {
        onNone: () => h.empty,
        onSome: songId => linkedSongCard(model, site, songId, h),
      }),
      ...Array.map(site.albums, album =>
        albumSection(model, site, album, maybeLinkedSongId, h),
      ),
      Array.match(site.singles, {
        onEmpty: () => h.empty,
        onNonEmpty: singles =>
          h.section(
            [h.Class('panel mt-4 px-3 pt-2 pb-1')],
            [
              h.h2([h.Class('marker py-1 text-lg')], ['Singles']),
              h.ol(
                [h.Class('divide-y divide-paper-dark/60')],
                Array.map(singles, (track, index) =>
                  trackRow(
                    model,
                    site,
                    track,
                    index,
                    singlesQueue,
                    maybeLinkedSongId,
                    isPlayable(track)
                      ? collectButton(model, songTape(site, track), '+ Tape', h)
                      : h.empty,
                    h,
                  ),
                ),
              ),
            ],
          ),
      }),
      Array.isReadonlyArrayEmpty(site.albums) &&
      Array.isReadonlyArrayEmpty(site.singles)
        ? h.div(
            [h.Class('mt-4')],
            [
              emptyView(
                'Nothing released yet',
                `${site.name} hasn’t released anything publicly. Follow them to hear when they do.`,
                h,
              ),
            ],
          )
        : h.empty,
      Array.match(site.friends, {
        onEmpty: () => h.empty,
        onNonEmpty: friends =>
          h.section(
            [],
            [
              sectionTitle('Friends', h),
              h.ul(
                [h.Class('flex flex-wrap gap-2')],
                Array.map(friends, friend =>
                  h.keyed('li')(
                    friend.origin,
                    [],
                    [
                      h.a(
                        [
                          h.Href(siteHref(friend.origin)),
                          h.Class('chip text-ink hover:text-signal'),
                        ],
                        [friend.name],
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
      }),
    ],
  )
}

const siteDeck = (model: PageModel, origin: string, h: H): Html =>
  Option.match(
    Option.flatMap(Record.get(model.sites, origin), data =>
      data._tag === 'Success' ? Option.some(data.data) : Option.none(),
    ),
    {
      onNone: () =>
        deckView(
          [
            h.p([h.Class('label')], [hostOf(origin)]),
            h.p(
              [h.Class('mt-1 text-lg text-deck-ink')],
              ['Audetic Takes site'],
            ),
          ],
          h,
        ),
      onSome: site =>
        deckView(
          [
            h.div(
              [h.Class('absolute top-3 right-3 flex gap-3')],
              [
                externalLink(
                  joinUrl(site.origin),
                  'Join list ↗',
                  h,
                  'label text-deck-dim! hover:text-signal!',
                ),
                externalLink(
                  site.origin,
                  'Site ↗',
                  h,
                  'label text-deck-dim! hover:text-signal!',
                ),
              ],
            ),
            h.p([h.Class('label pr-36')], [hostOf(site.origin)]),
            h.h1(
              [h.Class('mt-1 truncate text-2xl font-semibold text-deck-ink')],
              [site.name],
            ),
            site.tagline === ''
              ? h.empty
              : h.p(
                  [h.Class('mt-1 line-clamp-2 text-xs text-deck-dim')],
                  [site.tagline],
                ),
            h.p(
              [
                h.Class(
                  'mt-3 font-mono text-[10px] tracking-widest text-deck-dim uppercase',
                ),
              ],
              [
                `${plural(site.albums.length, 'album', 'albums')} · ${plural(site.singles.length, 'single', 'singles')}${Option.match(
                  site.maybeSoftwareVersion,
                  {
                    onNone: () => '',
                    onSome: version => ` · Takes ${version}`,
                  },
                )}`,
              ],
            ),
          ],
          h,
        ),
    },
  )

export const siteView = (
  model: PageModel,
  origin: string,
  maybeLinkedSongId: Option.Option<string>,
  h: H,
): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  const maybeSite = Option.flatMap(Record.get(model.sites, origin), data =>
    data._tag === 'Success' ? Option.some(data.data) : Option.none(),
  )
  const following = isFollowing(shelf, origin)
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      siteDeck(model, origin, h),
      siteDataView(
        Record.get(model.sites, origin),
        site => siteBody(model, site, maybeLinkedSongId, h),
        Message.ClickedRetrySite({ origin }),
        h,
      ),
      dockView(
        isPlayerActive,
        Option.match(maybeSite, {
          onNone: () => [
            h.a(
              [h.Href(followingRouter()), h.Class('key flex-1')],
              ['← Following'],
            ),
          ],
          onSome: site => [
            h.button(
              [
                h.Type('button'),
                h.Class(`key flex-1 ${following ? '' : 'key-signal'}`),
                h.AriaPressed(following ? 'true' : 'false'),
                h.OnClick(
                  following
                    ? Message.ClickedUnfollow({ origin })
                    : Message.ClickedFollow({ origin, name: site.name }),
                ),
              ],
              [following ? '✓ Following' : '+ Follow'],
            ),
            h.button(
              [
                h.Type('button'),
                h.Class('key flex-1'),
                h.Disabled(Array.isReadonlyArrayEmpty(siteQueue(site))),
                h.OnClick(
                  Message.ClickedPlay({
                    queue: siteQueue(site),
                    startIndex: 0,
                  }),
                ),
              ],
              ['▶ Play all'],
            ),
          ],
        }),
        h,
      ),
    ],
  )
}

export const badSiteView = (input: string, h: H): Html =>
  h.div(
    [h.Class('mt-6')],
    [
      emptyView(
        'Not a site Tapes can open',
        `“${input}” isn’t an https address of an Audetic Takes site.`,
        h,
        h.a([h.Href(followingRouter()), h.Class('key')], ['Add an artist']),
      ),
    ],
  )
