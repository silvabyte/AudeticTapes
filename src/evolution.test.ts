import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import {
  readCatalogEvolution,
  readTrackEvolution,
  takeLabel,
} from './evolution'

const playable = (evolution: unknown) => ({
  _tag: 'Playable',
  songId: 'undertow',
  takeId: 'take-7',
  title: 'Undertow',
  maybeDurationMs: 200_000,
  evolution,
})

describe('reading Evolution takes', () => {
  test('reads the shape the design names, TK 01 first', () => {
    const takes = readTrackEvolution(
      playable([
        {
          takeId: 'take-7',
          number: 7,
          recordedAt: 300,
          maybeDurationMs: 200_000,
          maybeLinerNote: 'The one we kept.',
          isPrimary: true,
        },
        {
          takeId: 'take-1',
          number: 1,
          recordedAt: 100,
          maybeDurationMs: null,
          maybeLinerNote: null,
          isPrimary: false,
        },
      ]),
    )
    expect(takes).toEqual([
      {
        takeId: 'take-1',
        number: 1,
        maybeRecordedAt: Option.some(100),
        maybeDurationMs: Option.none(),
        maybeLinerNote: Option.none(),
        isPrimary: false,
        maybeSharedAt: Option.none(),
      },
      {
        takeId: 'take-7',
        number: 7,
        maybeRecordedAt: Option.some(300),
        maybeDurationMs: Option.some(200_000),
        maybeLinerNote: Option.some('The one we kept.'),
        isPrimary: true,
        maybeSharedAt: Option.none(),
      },
    ])
  })

  test('a site older than Evolution has none, and that is not an error', () => {
    const { evolution: _, ...older } = playable([])
    expect(readTrackEvolution(older)).toEqual([])
    expect(readTrackEvolution(playable(null))).toEqual([])
    expect(readTrackEvolution(playable('soon'))).toEqual([])
    expect(readTrackEvolution(null)).toEqual([])
  })

  test('skips takes it can’t read and keeps the rest', () => {
    const takes = readTrackEvolution(
      playable([
        'not a take',
        { number: 2 },
        { takeId: '', number: 3 },
        { takeId: 'take-4', number: 'four' },
        { takeId: 'take-4', number: 4 },
      ]),
    )
    expect(takes.map(take => [take.takeId, take.number])).toEqual([
      ['take-4', 4],
    ])
  })

  test('fills what a site leaves out: numbers by order, primary by the track', () => {
    const takes = readTrackEvolution(
      playable([
        { takeId: 'take-2', linerNote: '  first light  ', sharedAt: 9 },
        { takeId: 'take-7' },
      ]),
    )
    expect(
      takes.map(take => ({
        id: take.takeId,
        number: take.number,
        isPrimary: take.isPrimary,
        note: take.maybeLinerNote,
        sharedAt: take.maybeSharedAt,
      })),
    ).toEqual([
      {
        id: 'take-2',
        number: 1,
        isPrimary: false,
        note: Option.some('first light'),
        sharedAt: Option.some(9),
      },
      {
        id: 'take-7',
        number: 2,
        isPrimary: true,
        note: Option.none(),
        sharedAt: Option.none(),
      },
    ])
  })

  test('collects every song’s takes from a catalog, albums and singles', () => {
    const catalog = {
      profile: { name: 'Wrens', tagline: '' },
      albums: [
        {
          album: { id: 'a', title: 'Tidelines', createdAt: 0 },
          tracks: [
            playable([{ takeId: 'take-1', number: 1 }]),
            { _tag: 'ComingSoon', songId: 'later', title: 'Later' },
          ],
        },
      ],
      singles: [
        {
          ...playable([{ takeId: 'take-9', number: 1 }]),
          songId: 'single',
        },
        playable([]),
      ],
    }
    const evolutions = readCatalogEvolution(catalog)
    expect([...evolutions.keys()].sort()).toEqual(['single', 'undertow'])
    expect(readCatalogEvolution({ albums: 'nope' }).size).toBe(0)
  })

  test('labels takes the way the studio does', () => {
    const [first] = readTrackEvolution(playable([{ takeId: 'x', number: 3 }]))
    expect(first === undefined ? '' : takeLabel(first)).toBe('TK 03')
  })
})
