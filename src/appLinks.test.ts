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

  test('anything else is ignored', () => {
    expect(appPathOf('https://evil.example/m#M1abc')).toEqual(Option.none())
    expect(appPathOf('http://tapes.audetic.link/m')).toEqual(Option.none())
    expect(appPathOf('not a url')).toEqual(Option.none())
  })
})
