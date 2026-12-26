// Shared pieces of the Tapes look: the cassette, the J-card, the deck
// display, the dock, and small rows and buttons every page uses.

import { Option } from 'effect'
import { AsyncData } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'
import { renderSVG } from 'uqr'

import { shellHue } from './derive'
import { type Message } from './message'
import { type SiteData } from './model'
import { type Site } from './site'

type H = HtmlBuilder<Message>

// CASSETTE

export interface CassetteLook {
  readonly seed: string
  readonly isClear: boolean
  readonly isPlaying: boolean
}

const reel = (cx: number, h: H): Html =>
  h.g(
    [h.Class('reel')],
    [
      h.circle([
        h.Cx(`${cx}`),
        h.Cy('62'),
        h.Attribute('r', '15'),
        h.Fill('#f3ede1'),
      ]),
      h.circle([
        h.Cx(`${cx}`),
        h.Cy('62'),
        h.Attribute('r', '6'),
        h.Fill('#15130f'),
      ]),
      ...[0, 60, 120].map(angle =>
        h.rect([
          h.Attribute('x', `${cx - 1.5}`),
          h.Attribute('y', '48'),
          h.Width('3'),
          h.Height('8'),
          h.Fill('#15130f'),
          h.Transform(`rotate(${angle} ${cx} 62)`),
        ]),
      ),
    ],
  )

// An original cassette drawing: shell, label, window and two reels that turn
// while it plays.
export const cassetteView = (look: CassetteLook, label: string, h: H): Html =>
  h.svg(
    [
      h.ViewBox('0 0 200 128'),
      h.Class(`cassette w-full ${look.isClear ? 'cassette-clear' : ''}`),
      h.Style({ '--shell': `${shellHue(look.seed)}` }),
      h.DataAttribute('playing', look.isPlaying ? 'true' : 'false'),
      h.AriaHidden(true),
    ],
    [
      h.rect([
        h.Attribute('x', '2'),
        h.Attribute('y', '2'),
        h.Width('196'),
        h.Height('124'),
        h.Rx('10'),
        h.Fill('var(--shell-color)'),
        h.Stroke('var(--shell-dark)'),
        h.StrokeWidth('2'),
      ]),
      h.rect([
        h.Attribute('x', '14'),
        h.Attribute('y', '12'),
        h.Width('172'),
        h.Height('80'),
        h.Rx('6'),
        h.Fill('#f7f3ea'),
      ]),
      h.rect([
        h.Attribute('x', '14'),
        h.Attribute('y', '12'),
        h.Width('172'),
        h.Height('9'),
        h.Fill('#ff4d00'),
      ]),
      h.text(
        [
          h.Attribute('x', '24'),
          h.Attribute('y', '36'),
          h.FontSize('11'),
          h.Fill('#1a1714'),
          h.Class('marker'),
        ],
        [label.length > 26 ? `${label.slice(0, 25)}…` : label],
      ),
      h.rect([
        h.Attribute('x', '52'),
        h.Attribute('y', '44'),
        h.Width('96'),
        h.Height('36'),
        h.Rx('18'),
        h.Fill('#15130f'),
      ]),
      h.rect([
        h.Attribute('x', '84'),
        h.Attribute('y', '52'),
        h.Width('32'),
        h.Height('20'),
        h.Fill('#3b3129'),
      ]),
      reel(70, h),
      reel(130, h),
      h.path([
        h.Attribute('d', 'M40 126 L52 104 H148 L160 126 Z'),
        h.Fill('var(--shell-dark)'),
        h.Opacity('0.55'),
      ]),
    ],
  )

// DECK: the dark display at the top of every screen.

export const deckView = (
  children: ReadonlyArray<Html>,
  h: H,
  className = '',
): Html =>
  h.section(
    [h.Class(`deck relative overflow-hidden p-4 ${className}`)],
    children,
  )

export const deckTitle = (
  eyebrow: string,
  title: string,
  maybeSubtitle: Option.Option<string>,
  h: H,
): ReadonlyArray<Html> => [
  h.p([h.Class('label')], [eyebrow]),
  h.h1(
    [h.Class('mt-1 truncate text-xl font-semibold text-deck-ink sm:text-2xl')],
    [title],
  ),
  Option.match(maybeSubtitle, {
    onNone: () => h.empty,
    onSome: subtitle =>
      h.p([h.Class('mt-1 line-clamp-2 text-xs text-deck-dim')], [subtitle]),
  }),
]

// DOCK: a screen's primary action, stuck to the bottom in thumb reach. It
// sits above the player when the player is showing.
export const dockView = (
  isPlayerActive: boolean,
  children: ReadonlyArray<Html>,
  h: H,
): Html =>
  h.div(
    [
      h.Class(
        `no-print sticky z-10 -mx-4 mt-auto flex gap-2 border-t border-paper-dark/70 bg-paper/90 px-4 pt-3 backdrop-blur ${
          isPlayerActive
            ? 'bottom-32 pb-3'
            : 'bottom-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]'
        }`,
      ),
    ],
    children,
  )

// SITES

export const siteDataView = (
  maybeData: Option.Option<SiteData>,
  onSite: (site: Site) => Html,
  onRetry: Message,
  h: H,
): Html =>
  Option.match(maybeData, {
    onNone: () => h.empty,
    onSome: data =>
      AsyncData.match(data, {
        onIdle: () => h.empty,
        onLoading: () =>
          h.p(
            [h.Class('label py-10 text-center'), h.AriaLive('polite')],
            ['Tuning in…'],
          ),
        onRefreshing: onSite,
        onStale: ({ data: stale }) => onSite(stale),
        onSuccess: onSite,
        onFailure: error =>
          h.div(
            [
              h.Role('alert'),
              h.Class('flex flex-col items-center gap-3 py-10 text-center'),
            ],
            [
              h.p([h.Class('text-sm text-signal')], [error]),
              h.button(
                [h.Type('button'), h.Class('key'), h.OnClick(onRetry)],
                ['Try again'],
              ),
            ],
          ),
      }),
  })

// SMALL PIECES

export const sectionTitle = (
  title: string,
  h: H,
  trailing: Html = null,
): Html =>
  h.div(
    [h.Class('mt-6 mb-2 flex items-center justify-between gap-2')],
    [h.h2([h.Class('label')], [title]), trailing],
  )

export const emptyView = (
  title: string,
  body: string,
  h: H,
  action: Html = null,
): Html =>
  h.div(
    [h.Class('panel flex flex-col items-center gap-3 px-6 py-10 text-center')],
    [
      h.p([h.Class('marker text-2xl text-ink')], [title]),
      h.p([h.Class('max-w-sm text-sm text-ink-soft')], [body]),
      action,
    ],
  )

export const heartButton = (
  isSaved: boolean,
  title: string,
  message: Message,
  h: H,
): Html =>
  h.button(
    [
      h.Type('button'),
      h.Class(
        `flex size-10 shrink-0 items-center justify-center rounded-md text-lg transition-colors ${
          isSaved ? 'text-signal' : 'text-ink-faint hover:text-signal'
        }`,
      ),
      h.AriaLabel(
        isSaved
          ? `Remove ${title} from your Library`
          : `Save ${title} to your Library`,
      ),
      h.AriaPressed(isSaved ? 'true' : 'false'),
      h.OnClick(message),
    ],
    [isSaved ? '♥' : '♡'],
  )

export const externalLink = (
  href: string,
  label: string,
  h: H,
  className = 'label underline-offset-4 hover:text-signal hover:underline',
): Html =>
  h.a(
    [
      h.Href(href),
      h.Target('_blank'),
      h.Rel('noopener noreferrer'),
      h.Class(className),
    ],
    [label],
  )

export const qrView = (text: string, label: string, h: H): Html =>
  h.div([
    h.Class('qr rounded-md bg-white p-2'),
    h.Role('img'),
    h.AriaLabel(label),
    h.InnerHTML(renderSVG(text, { border: 1, pixelSize: 6 })),
  ])

export const noticeView = (
  maybeNotice: Option.Option<string>,
  h: H,
  onDismiss: Message,
): Html =>
  Option.match(maybeNotice, {
    onNone: () => h.empty,
    onSome: notice =>
      h.div(
        [
          h.Role('status'),
          h.Class(
            'no-print mx-auto mt-3 flex w-full max-w-5xl items-start gap-3 px-4',
          ),
        ],
        [
          h.p([h.Class('panel flex-1 px-3 py-2 text-sm text-ink')], [notice]),
          h.button(
            [
              h.Type('button'),
              h.Class('key size-10 px-0'),
              h.AriaLabel('Dismiss'),
              h.OnClick(onDismiss),
            ],
            ['✕'],
          ),
        ],
      ),
  })
