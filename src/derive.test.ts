import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import {
  MAX_EXPLORE_SITES,
  evolutionQueue,
  exploreCardOrigins,
  exploreSites,
  inboxItems,
  takesToMarkSeen,
  unreadCount,
} from './derive'
import { Edit } from './edits'
import { CardData, SiteData } from './model'
import { shelfOf } from './shared/shelf'
import { Tape, toRef } from './shared/tapeRef'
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
      exploreSites(shelf, sites, {}).map(({ origin, hop, isMutual }) => ({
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
    expect(exploreSites(shelf, sitesOf(site(wrens, 'Wrens', [])), {})).toEqual(
      [],
    )
  })
})

const cardOf = (
  origin: string,
  name: string,
  neighbors: ReadonlyArray<{ origin: string; name: string }>,
): CardData =>
  CardData.Success({
    data: {
      origin,
      name,
      tagline: `${name} tagline`,
      maybeCatalogUrl: Option.none(),
      neighbors,
      evolution: false,
      maybeSoftwareVersion: Option.some('0.5.0'),
    },
  })

describe('explore, from manifests alone', () => {
  const crow = 'https://crow.example'
  const shelf = shelfOf(followOps([{ origin: wrens, name: 'Wrens' }]))
  const sites = sitesOf(site(wrens, 'Wrens', [{ origin: moth, name: 'Moth' }]))

  test('hop one shows while its card is still being read', () => {
    expect(
      exploreSites(shelf, sites, { [moth]: CardData.Loading() }).map(
        ({ origin, status }) => ({ origin, status }),
      ),
    ).toEqual([{ origin: moth, status: 'Reading' }])
    expect(exploreCardOrigins(shelf, sites, {})).toEqual([moth])
  })

  test('a hop-one card leads on to hop two, and names and mutuals come from cards', () => {
    const cards = {
      [moth]: cardOf(moth, 'Moth (live)', [
        { origin: wrens, name: 'Wrens' },
        { origin: lark, name: 'Lark' },
      ]),
      [lark]: cardOf(lark, 'Lark', [{ origin: moth, name: 'Moth' }]),
    }
    expect(
      exploreSites(shelf, sites, cards).map(
        ({ origin, name, hop, isMutual, status, tagline }) => ({
          origin,
          name,
          hop,
          isMutual,
          status,
          tagline,
        }),
      ),
    ).toEqual([
      {
        origin: moth,
        name: 'Moth (live)',
        hop: 1,
        isMutual: true,
        status: 'Ok',
        tagline: 'Moth (live) tagline',
      },
      {
        origin: lark,
        name: 'Lark',
        hop: 2,
        isMutual: true,
        status: 'Ok',
        tagline: 'Lark tagline',
      },
    ])
    expect(exploreCardOrigins(shelf, sites, cards)).toEqual([moth, lark])
  })

  test('stops at two hops', () => {
    const cards = {
      [moth]: cardOf(moth, 'Moth', [{ origin: lark, name: 'Lark' }]),
      [lark]: cardOf(lark, 'Lark', [{ origin: crow, name: 'Crow' }]),
    }
    expect(
      exploreSites(shelf, sites, cards).map(({ origin }) => origin),
    ).toEqual([moth, lark])
    expect(exploreCardOrigins(shelf, sites, cards)).not.toContain(crow)
  })

  test('a neighbor that can’t be reached is listed last and not walked', () => {
    const many = sitesOf(
      site(wrens, 'Wrens', [
        { origin: moth, name: 'Moth' },
        { origin: crow, name: 'Crow' },
      ]),
    )
    const cards = {
      [moth]: CardData.Failure({ error: 'offline' }),
      [crow]: cardOf(crow, 'Crow', []),
    }
    expect(
      exploreSites(shelf, many, cards).map(({ origin, status }) => ({
        origin,
        status,
      })),
    ).toEqual([
      { origin: crow, status: 'Ok' },
      { origin: moth, status: 'Unreachable' },
    ])
  })

  test('a neighbor whose catalog failed still gets its card read', () => {
    const withFailure = {
      ...sites,
      [moth]: SiteData.Failure({ error: 'catalog broke' }),
    }
    expect(exploreCardOrigins(shelf, withFailure, {})).toEqual([moth])
    expect(
      exploreCardOrigins(shelf, { ...sites, [moth]: SiteData.Loading() }, {}),
    ).toEqual([])
  })

  test('never lists more than the cap', () => {
    const neighbors = Array.from({ length: 60 }, (_, index) => ({
      origin: `https://n${index}.example`,
      name: `N${index}`,
    }))
    const crowded = sitesOf(site(wrens, 'Wrens', neighbors))
    expect(exploreSites(shelf, crowded, {}).length).toBe(MAX_EXPLORE_SITES)
  })
})

describe('evolution in the inbox', () => {
  const evolutionTrack = {
    ...track('undertow', Option.some(NOW - DAY)),
    evolution: [
      {
        takeId: 'take-1',
        number: 1,
        maybeRecordedAt: Option.some(NOW - 30 * DAY),
        maybeDurationMs: Option.none(),
        maybeLinerNote: Option.none(),
        isPrimary: false,
        maybeSharedAt: Option.none(),
      },
      {
        takeId: 'take-4',
        number: 4,
        maybeRecordedAt: Option.some(NOW - 10 * DAY),
        maybeDurationMs: Option.none(),
        maybeLinerNote: Option.some('Slower.'),
        isPrimary: false,
        maybeSharedAt: Option.some(NOW + DAY),
      },
    ],
  }
  const wrensSite = site(wrens, 'Wrens', [], [evolutionTrack])
  const ref = toRef(Tape.Evolution({ origin: wrens, songId: 'undertow' }))

  test('a take shared after you collected the tape shows up as new', () => {
    const shelf = shelfOf(
      opsOf([
        Edit.Collect({
          ref,
          title: 'Song undertow',
          artist: 'Wrens',
          trackCount: 1,
          seenTakes: ['take-1'],
        }),
      ]),
    )
    const items = inboxItems(shelf, sitesOf(wrensSite))
    expect(
      items
        .filter(item => item.kind === 'NewTake')
        .map(item => ({ title: item.title, isUnread: item.isUnread })),
    ).toEqual([{ title: 'TK 04 added to Song undertow', isUnread: true }])
  })

  const collect = (seenTakes: ReadonlyArray<string>) =>
    Edit.Collect({
      ref,
      title: 'Song undertow',
      artist: 'Wrens',
      trackCount: 1,
      seenTakes,
    })
  const newTakes = (ops: ReturnType<typeof opsOf>) =>
    inboxItems(shelfOf(ops), sitesOf(wrensSite))
      .filter(item => item.kind === 'NewTake')
      .map(item => item.title)

  test('a tape collected before the app remembered takes shows none', () => {
    const ops = opsOf([collect([])]).map(op => ({
      ...op,
      value: Option.some(
        JSON.stringify({
          title: 'Song undertow',
          artist: 'Wrens',
          trackCount: 1,
          collectedAt: NOW,
        }),
      ),
    }))
    expect(newTakes(ops)).toEqual([])
  })

  test('a tape collected before any takes were shared tells you of every one', () => {
    expect(newTakes(opsOf([collect([])]))).toEqual([
      'TK 04 added to Song undertow',
      'TK 01 added to Song undertow',
    ])
  })

  test('a new take stays unread until you mark the Inbox read, however old', () => {
    const ops = opsOf([
      collect(['take-1']),
      Edit.MarkPrefNow({ name: 'inbox.readAt' }),
    ])
    const sites = sitesOf({
      ...wrensSite,
      singles: [
        {
          ...evolutionTrack,
          evolution: evolutionTrack.evolution.map(take => ({
            ...take,
            maybeSharedAt: Option.none(),
          })),
        },
      ],
    })
    const shelf = shelfOf(ops)
    expect(unreadCount(shelf, sites)).toBe(1)
    expect(inboxItems(shelf, sites)[0]?.kind).toBe('NewTake')

    const marked = takesToMarkSeen(shelf, sites)
    expect(marked.map(({ seenTakes }) => seenTakes)).toEqual([
      ['take-1', 'take-4'],
    ])
    const after = shelfOf([
      ...ops,
      ...opsOf(
        marked.map(seen => Edit.SeeTakes(seen)),
        NOW + DAY,
      ),
    ])
    expect(unreadCount(after, sites)).toBe(0)
    expect(after.tapes[0]?.collectedAt).toBe(NOW)
  })

  test('an Evolution tape plays every shared take, TK 01 first', () => {
    expect(
      evolutionQueue(wrensSite, evolutionTrack).map(queued => [
        queued.src,
        queued.title,
      ]),
    ).toEqual([
      [`${wrens}/api/takes/take-1/audio`, 'Song undertow · TK 01'],
      [`${wrens}/api/takes/take-4/audio`, 'Song undertow · TK 04'],
    ])
  })
})
