import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { normalizeOrigin } from './origin'

describe('normalizeOrigin', () => {
  test('one site is one key, however it is written', () => {
    const wrens = Option.some('https://wrens.example')
    expect(normalizeOrigin('wrens.example')).toEqual(wrens)
    expect(normalizeOrigin(' https://WRENS.example/ ')).toEqual(wrens)
    expect(normalizeOrigin('https://wrens.example:443/song/1?x#y')).toEqual(
      wrens,
    )
    expect(normalizeOrigin('https://wrens.example.')).toEqual(wrens)
    expect(normalizeOrigin('https://wrens.example.:8443/a')).toEqual(
      Option.some('https://wrens.example:8443'),
    )
  })

  test('only public https sites and local dev hosts are sites', () => {
    expect(normalizeOrigin('http://wrens.example')).toEqual(Option.none())
    expect(normalizeOrigin('https://intranet')).toEqual(Option.none())
    expect(normalizeOrigin('javascript://wrens.example')).toEqual(Option.none())
    expect(normalizeOrigin('')).toEqual(Option.none())
    expect(normalizeOrigin('http://localhost:8701/')).toEqual(
      Option.some('http://localhost:8701'),
    )
  })
})
