import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { exploreSites, inboxItems, unreadCount } from './derive'
import { Edit } from './edits'
import { SiteData } from './model'
import { shelfOf } from './shared/shelf'
import {
  DAY,
  NOW,
  followOps,
  lark,
  moth,
  opsOf,
  site,
  track,
  wrens,
} from './test/fixtures'

const sitesOf = (...loaded: ReadonlyArray<ReturnType<typeof site>>) =>
  Object.fromEntries(
    loaded.map(each => [each.origin, SiteData.Success({ data: each })]),
  )

describe('inbox', () => {
  const wrensSite = site(
    wrens,
    'Wrens',
    [],
    [
      track('new', Option.some(NOW - DAY)),
      track('recent', Option.some(NOW - 10 * DAY)),
      track('old', Option.some(NOW - 90 * DAY)),
      track('soon', Option.none(), false),
    ],
  )

  test('lists releases from the last month and teasers, newest first', () => {
    const shelf = shelfOf(followOps([{ origin: wrens, name: 'Wrens' }]))
    const items = inboxItems(shelf, sitesOf(wrensSite))
    expect(items.map(item => [item.songId, item.kind])).toEqual([
      ['new', 'Released'],
      ['recent', 'Released'],
      ['soon', 'ComingSoon'],
    ])
    expect(unreadCount(shelf, sitesOf(wrensSite))).toBe(2)
  })

  test('marking the inbox read clears releases up to that moment', () => {
    const shelf = shelfOf(
      opsOf([
        Edit.Follow({ origin: wrens, name: 'Wrens' }),
        Edit.MarkPrefNow({ name: 'inbox.readAt' }),
      ]),
    )
    expect(unreadCount(shelf, sitesOf(wrensSite))).toBe(0)
  })

  test('sites that have not loaded yet add nothing', () => {
    const shelf = shelfOf(followOps([{ origin: wrens, name: 'Wrens' }]))
    expect(inboxItems(shelf, {})).toEqual([])
  })
})

describe('explore', () => {
  test('walks two hops out, skips who you follow and flags mutual neighbors', () => {
    const shelf = shelfOf(followOps([{ origin: wrens, name: 'Wrens' }]))
    const sites = sitesOf(
      site(wrens, 'Wrens', [{ origin: moth, name: 'Moth' }]),
      site(moth, 'Moth', [
        { origin: wrens, name: 'Wrens' },
        { origin: lark, name: 'Lark' },
      ]),
    )
    expect(
      exploreSites(shelf, sites).map(({ origin, hop, isMutual }) => ({
        origin,
        hop,
        isMutual,
      })),
    ).toEqual([
      { origin: moth, hop: 1, isMutual: true },
      { origin: lark, hop: 2, isMutual: false },
    ])
  })

  test('is empty when nobody lists neighbors', () => {
    const shelf = shelfOf(followOps([{ origin: wrens, name: 'Wrens' }]))
    expect(exploreSites(shelf, sitesOf(site(wrens, 'Wrens', [])))).toEqual([])
  })
})
