// Explore: the webring, two hops out from the artists a fan follows. Each
// Takes site lists its own friends; Tapes walks them on the device.

import { Array, Option, Record } from 'effect'
import { AsyncData } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'

import { type ExploreSite, exploreSites, loadedSite } from '../derive'
import { plural } from '../format'
import { Message } from '../message'
import { followingRouter, siteHref } from '../route'
import { hostOf } from '../shared/origin'
import { isFollowing } from '../shared/shelf'
import { deckView, dockView, emptyView, sectionTitle } from '../ui'
import { type PageModel, viewContext } from './context'
import { isolated } from './dotted'

type H = HtmlBuilder<Message>

const nameOf = (model: PageModel, origin: string): string => {
  const { shelf } = viewContext(model)
  return Option.getOrElse(
    Option.firstSomeOf([
      Option.map(
        Array.findFirst(shelf.following, follow => follow.origin === origin),
        follow => follow.name,
      ),
      Option.map(loadedSite(model.sites, origin), site => site.name),
      Option.map(
        Option.flatMap(Record.get(model.cards, origin), AsyncData.getData),
        card => card.name,
      ),
    ]),
    () => hostOf(origin),
  )
}

const siteRow = (model: PageModel, site: ExploreSite, h: H): Html => {
  const { shelf } = viewContext(model)
  const followed = isFollowing(shelf, site.origin)
  return h.keyed('li')(
    site.origin,
    [h.Class('flex items-center gap-3 py-2.5')],
    [
      h.a(
        [h.Href(siteHref(site.origin)), h.Class('min-w-0 flex-1')],
        [
          h.p(
            [h.Class('flex items-center gap-2')],
            [
              h.span(
                [
                  h.Class(
                    `truncate font-medium ${site.status === 'Unreachable' ? 'text-ink-soft' : ''}`,
                  ),
                ],
                [site.name],
              ),
              site.isMutual
                ? h.span(
                    [
                      h.Class('chip shrink-0 text-go-ink'),
                      h.Title('They list each other as friends'),
                    ],
                    ['⇄ Mutual'],
                  )
                : h.empty,
            ],
          ),
          site.tagline === ''
            ? h.empty
            : h.p([h.Class('truncate text-xs text-ink-soft')], [site.tagline]),
          h.p(
            [h.Class('truncate font-mono text-[11px] text-ink-soft')],
            [
              `${hostOf(site.origin)} · via `,
              ...Array.intersperse(
                Array.map(site.via, origin =>
                  isolated(nameOf(model, origin), h),
                ),
                ', ',
              ),
            ],
          ),
        ],
      ),
      followed
        ? h.span([h.Class('label px-2 text-go')], ['Following'])
        : site.status === 'Unreachable'
          ? h.span(
              [
                h.Class('label px-2'),
                h.Title(
                  'Listed as a friend, but it isn’t answering as an Audetic Takes site right now.',
                ),
              ],
              ['Can’t reach'],
            )
          : h.button(
              [
                h.Type('button'),
                h.Class('key shrink-0'),
                h.AriaLabel(`Follow ${site.name}`),
                h.OnClick(
                  Message.ClickedFollow({
                    origin: site.origin,
                    name: site.name,
                  }),
                ),
              ],
              ['+ Follow'],
            ),
    ],
  )
}

const hopSection = (
  model: PageModel,
  title: string,
  sites: ReadonlyArray<ExploreSite>,
  h: H,
): Html =>
  Array.match(sites, {
    onEmpty: () => h.empty,
    onNonEmpty: rows =>
      h.div(
        [],
        [
          sectionTitle(title, h),
          h.ul(
            [h.Class('panel divide-y divide-paper-dark/70 px-3')],
            Array.map(rows, site => siteRow(model, site, h)),
          ),
        ],
      ),
  })

export const exploreView = (model: PageModel, h: H): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  const sites = exploreSites(shelf, model.sites, model.cards)
  const hopOne = Array.filter(sites, site => site.hop === 1)
  const hopTwo = Array.filter(sites, site => site.hop === 2)
  const reading = Array.length(
    Array.filter(sites, site => site.status === 'Reading'),
  )
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      deckView(
        [
          h.p([h.Class('label')], ['Explore']),
          h.p(
            [h.Class('mt-1 text-lg text-deck-ink'), h.AriaLive('polite')],
            [
              `${plural(sites.length, 'friend', 'friends')}${
                reading > 0 ? ` · reading ${reading}…` : ''
              }`,
            ],
          ),
          h.p(
            [h.Class('text-xs text-deck-dim')],
            [
              'Artists list the sites they love. Tapes walks that webring two hops out from who you follow. No charts, no algorithm.',
            ],
          ),
        ],
        h,
      ),
      Array.match(sites, {
        onEmpty: () =>
          h.div(
            [h.Class('mt-6')],
            [
              Array.isReadonlyArrayNonEmpty(shelf.following)
                ? emptyView(
                    'No friends listed yet',
                    'None of the artists you follow list friends yet. Sites on Audetic Takes v0.5 and later can name the artists they love; they show up here.',
                    h,
                  )
                : emptyView(
                    'Start with one artist',
                    'Explore grows out from the artists you follow.',
                    h,
                    h.a(
                      [h.Href(followingRouter()), h.Class('key key-signal')],
                      ['+ Add an artist'],
                    ),
                  ),
            ],
          ),
        onNonEmpty: () =>
          h.div(
            [],
            [
              hopSection(model, 'Friends of who you follow', hopOne, h),
              hopSection(model, 'Two hops out', hopTwo, h),
            ],
          ),
      }),
      dockView(
        isPlayerActive,
        [
          h.button(
            [
              h.Type('button'),
              h.Class('key flex-1'),
              h.OnClick(Message.ClickedRefreshSites()),
            ],
            ['↻ Walk the ring again'],
          ),
        ],
        h,
      ),
    ],
  )
}
