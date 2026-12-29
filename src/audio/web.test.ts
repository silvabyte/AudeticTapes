import { Option } from 'effect'
import { describe, expect, test, vi } from 'vitest'

import { type AudioEvent } from './output'

const pendingBlob = vi.hoisted(() => ({
  resolve: (_blob: Option.Option<Blob>): void => undefined,
}))

vi.mock('../offline/store', () => ({
  hasSavedCopy: () => true,
  offlineBlob: () =>
    new Promise<Option.Option<Blob>>(resolve => {
      pendingBlob.resolve = resolve
    }),
}))

const { makeWebOutput } = await import('./web')

const nowPlaying = {
  title: 'Undertow',
  artist: 'The Wrens',
  album: 'Tidelines',
  knownDurationMs: 20_000,
}

describe('the web audio output', () => {
  test('pausing a saved song before it has loaded says Paused', () => {
    const output = makeWebOutput()
    const events: Array<AudioEvent['_tag']> = []
    output.listen(event => events.push(event._tag))

    void output.load('https://wrens.example/a', nowPlaying, {
      hasPrevious: false,
      hasNext: false,
    })
    output.pause()

    expect(events).toContain('Paused')
    pendingBlob.resolve(Option.none())
  })
})
