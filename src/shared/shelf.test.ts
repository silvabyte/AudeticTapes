import { Array, Option } from 'effect'
import { describe, expect, it } from 'vitest'

import * as Hlc from './hlc'
import {
  type Op,
  decodeOps,
  encodeOps,
  followKey,
  merge,
  saveKey,
  shelfOf,
  tapeKey,
} from './shelf'
import { TapeRef } from './tapeRef'

const op = (
  at: number,
  device: string,
  key: string,
  value: string | null,
): Op => ({
  at: Hlc.tick(Hlc.ZERO, at),
  device,
  key,
  value: Option.fromNullOr(value),
})

const follow = (name: string, followedAt: number) =>
  JSON.stringify({ name, followedAt })

const phone = [
  op(1, 'phone', followKey('https://wrens.example'), follow('The Wrens', 1)),
  op(5, 'phone', followKey('https://mara.band'), follow('Mara', 5)),
]
const laptop = [
  op(3, 'laptop', followKey('https://lowtide.example'), follow('Low Tide', 3)),
  op(7, 'laptop', followKey('https://mara.band'), null),
]

describe('merging shelves', () => {
  it('gives two devices the same shelf in either order', () => {
    expect(merge([...phone, ...laptop])).toEqual(merge([...laptop, ...phone]))
  })

  it('lets a later unfollow beat the follow', () => {
    const shelf = shelfOf([...phone, ...laptop])
    expect(Array.map(shelf.following, ({ name }) => name)).toEqual([
      'Low Tide',
      'The Wrens',
    ])
  })

  it('breaks ties the same way everywhere, by device id', () => {
    const key = followKey('https://wrens.example')
    const a = op(9, 'a-device', key, follow('A', 9))
    const b = op(9, 'b-device', key, follow('B', 9))
    expect(merge([a, b])).toEqual([b])
    expect(merge([b, a])).toEqual([b])
  })

  it('is idempotent when ops are replayed', () => {
    const once = merge([...phone, ...laptop])
    expect(merge([...once, ...phone, ...laptop, ...once])).toEqual(once)
  })
})

describe('reading a shelf', () => {
  it('skips keys and values this version cannot read', () => {
    const shelf = shelfOf([
      op(1, 'd', 'sticker https://wrens.example', '{}'),
      op(2, 'd', followKey('https://wrens.example'), 'not json'),
      op(
        3,
        'd',
        saveKey('https://wrens.example', 'song-1'),
        JSON.stringify({
          title: 'Harbor Lights',
          artist: 'The Wrens',
          savedAt: 3,
          mood: 'new field',
        }),
      ),
    ])
    expect(shelf.following).toEqual([])
    expect(shelf.library).toEqual([
      {
        origin: 'https://wrens.example',
        songId: 'song-1',
        title: 'Harbor Lights',
        artist: 'The Wrens',
        savedAt: 3,
      },
    ])
  })

  it('lists tapes newest first', () => {
    const tape = (ref: string, collectedAt: number) =>
      op(
        collectedAt,
        'd',
        tapeKey(TapeRef.make(ref)),
        JSON.stringify({ title: ref, artist: 'x', trackCount: 1, collectedAt }),
      )
    const shelf = shelfOf([
      tape('https://wrens.example/album/a', 1),
      tape('https://wrens.example/song/b', 2),
    ])
    expect(Array.map(shelf.tapes, ({ ref }) => ref)).toEqual([
      'https://wrens.example/song/b',
      'https://wrens.example/album/a',
    ])
  })

  it('round-trips the op log through JSON', () => {
    const ops = [...phone, ...laptop]
    expect(decodeOps(encodeOps(ops))).toEqual(Option.some(ops))
  })
})

describe('the clock', () => {
  it('moves forward even when the wall clock goes back', () => {
    const first = Hlc.tick(Hlc.ZERO, 1_000)
    const second = Hlc.tick(first, 500)
    expect(second > first).toBe(true)
    expect(Hlc.wallMs(second)).toBe(1_000)
  })
})
