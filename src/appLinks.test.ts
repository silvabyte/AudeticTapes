import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { appPathOf } from './appLinks'

describe('links that open the native app', () => {
  test('a link to Tapes becomes the same place in the app', () => {
    expect(appPathOf('https://tapes.audetic.link/m#M1abc')).toEqual(
      Option.some('/m#M1abc'),
    )
    expect(
      appPathOf(
        'https://tapes.audetic.link/c?site=https%3A%2F%2Fwrens.example&song=s1',
      ),
    ).toEqual(Option.some('/c?site=https%3A%2F%2Fwrens.example&song=s1'))
  })

  test('the app’s own scheme opens the same places', () => {
    expect(appPathOf('audetic-tapes://explore')).toEqual(
      Option.some('/explore'),
    )
    expect(
      appPathOf('audetic-tapes://site?site=http%3A%2F%2Flocalhost%3A8701'),
    ).toEqual(Option.some('/site?site=http%3A%2F%2Flocalhost%3A8701'))
    expect(appPathOf('audetic-tapes://m#M1abc')).toEqual(
      Option.some('/m#M1abc'),
    )
    expect(appPathOf('audetic-tapes://')).toEqual(Option.some('/'))
    expect(appPathOf('audetic-tapes:/explore')).toEqual(Option.some('/explore'))
    expect(appPathOf('audetic-tapes:////evil.example/x')).toEqual(
      Option.some('/evil.example/x'),
    )
    expect(appPathOf('audetic-tapes:/\\evil.example/x')).toEqual(
      Option.some('/evil.example/x'),
    )
    expect(appPathOf('https://tapes.audetic.link//evil.example/x')).toEqual(
      Option.some('/evil.example/x'),
    )
  })

  test('anything else is ignored', () => {
    expect(appPathOf('https://evil.example/m#M1abc')).toEqual(Option.none())
    expect(appPathOf('http://tapes.audetic.link/m')).toEqual(Option.none())
    expect(appPathOf('not a url')).toEqual(Option.none())
  })
})
