import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

import { normalizeOrigin } from './origin'
import { Tape, parseRef, toRef } from './tapeRef'

describe('tape refs', () => {
  it('round-trip every kind', () => {
    const tapes = [
      Tape.Album({ origin: 'https://wrens.example', albumId: 'album 1' }),
      Tape.Song({ origin: 'https://wrens.example', songId: 'song-1' }),
      Tape.Evolution({ origin: 'http://localhost:1337', songId: 'song-1' }),
      Tape.Mix({ code: 'TTEKdCB4' }),
    ]
    tapes.forEach(tape => {
      expect(parseRef(toRef(tape))).toEqual(Option.some(tape))
    })
  })

  it('refuse what is not a tape', () => {
    expect(parseRef('https://wrens.example/sticker/1')).toEqual(Option.none())
    expect(parseRef('mix:')).toEqual(Option.none())
  })
})

describe('site origins', () => {
  it('accept what fans paste', () => {
    expect(normalizeOrigin('wrens.example/listen/song-1')).toEqual(
      Option.some('https://wrens.example'),
    )
    expect(normalizeOrigin(' https://Wrens.Example/ ')).toEqual(
      Option.some('https://wrens.example'),
    )
    expect(normalizeOrigin('http://localhost:1337')).toEqual(
      Option.some('http://localhost:1337'),
    )
  })

  it('refuse other schemes, plain http and bare words', () => {
    expect(normalizeOrigin('javascript:alert(1)')).toEqual(Option.none())
    expect(normalizeOrigin('http://wrens.example')).toEqual(Option.none())
    expect(normalizeOrigin('wrens')).toEqual(Option.none())
    expect(normalizeOrigin('')).toEqual(Option.none())
  })
})
