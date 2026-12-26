import { Result } from 'effect'
import { describe, expect, it } from 'vitest'

import { type Mix, fork, fromCode, fromText, toCode, toText } from './mix'

const nightDrives: Mix = {
  title: 'Night drives',
  curator: 'jo',
  passedBy: [],
  entries: [
    { site: 'https://lowtide.workers.dev', song: 's_1' },
    { site: 'https://mara.band', song: 's_9' },
    { site: 'https://lowtide.workers.dev', song: 's_4' },
  ],
}

describe('a mix code', () => {
  it('survives the round trip through a URL fragment', () => {
    expect(fromCode(toCode(nightDrives))).toEqual(Result.succeed(nightDrives))
  })

  it('writes a site once however many of its songs the mix holds', () => {
    expect(
      toText({
        title: 'x',
        curator: 'y',
        passedBy: [],
        entries: [
          { site: 'https://a.dev', song: '1' },
          { site: 'https://a.dev', song: '2' },
        ],
      }),
    ).toBe('M1\nt x\nc y\ns https://a.dev\ne 0 1\ne 0 2\n')
  })

  it('reads the M1 text the Blood reference writes', () => {
    expect(fromText('M1\nt x\nc y\ns https://a.dev\ne 0 1\ne 0 2\n')).toEqual(
      Result.succeed({
        title: 'x',
        curator: 'y',
        passedBy: [],
        entries: [
          { site: 'https://a.dev', song: '1' },
          { site: 'https://a.dev', song: '2' },
        ],
      }),
    )
  })

  it('refuses garbage instead of half-reading it', () => {
    expect(Result.isFailure(fromCode('!!!'))).toBe(true)
    expect(Result.isFailure(fromText('M1\ne 3 song'))).toBe(true)
    expect(Result.isFailure(fromText('M2\nt x'))).toBe(true)
    expect(Result.isFailure(fromText('M1\ns javascript:alert(1)'))).toBe(true)
  })

  it('keeps titles on one line', () => {
    const code = toCode({ ...nightDrives, title: 'two\nlines' })
    expect(Result.map(fromCode(code), mix => mix.title)).toEqual(
      Result.succeed('two lines'),
    )
  })

  it('skips record kinds it does not know', () => {
    expect(
      Result.map(
        fromText('M1\nt x\nz future\ns https://a.dev\ne 0 1\n'),
        mix => mix.entries.length,
      ),
    ).toEqual(Result.succeed(1))
  })
})

describe('passing the aux', () => {
  it('makes the copy yours and remembers who handed it over', () => {
    const forked = fork(fork(nightDrives, 'sam'), 'ali')
    expect(forked.curator).toBe('ali')
    expect(forked.passedBy).toEqual(['jo', 'sam'])
    expect(fromCode(toCode(forked))).toEqual(Result.succeed(forked))
  })
})
