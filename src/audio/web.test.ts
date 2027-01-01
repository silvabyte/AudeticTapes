import { Option } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vitest'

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
  afterEach(() => {
    vi.restoreAllMocks()
  })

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

  const transport = { hasPrevious: false, hasNext: true }

  // Starts loading a saved song and hands back the <audio> element.
  const loadSaved = (output: ReturnType<typeof makeWebOutput>) => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined)
    void output.load('https://wrens.example/a', nowPlaying, transport)
    const element: unknown = play.mock.contexts[0]
    if (!(element instanceof HTMLMediaElement)) {
      throw new Error('The output never asked its element to play.')
    }
    return { element, play }
  }

  test('a saved song asks for sound inside the tap, before its copy has arrived', () => {
    const { play } = loadSaved(makeWebOutput())

    expect(play).toHaveBeenCalledTimes(1)
    pendingBlob.resolve(Option.none())
  })

  test('the song before ending while a saved one is on its way doesn’t skip it', async () => {
    const output = makeWebOutput()
    const events: Array<AudioEvent['_tag']> = []
    output.listen(event => events.push(event._tag))
    const { element } = loadSaved(output)

    element.dispatchEvent(new Event('ended'))
    expect(events).not.toContain('Ended')

    pendingBlob.resolve(Option.none())
    await Promise.resolve()
    element.dispatchEvent(new Event('ended'))
    expect(events).toContain('Ended')
  })

  test('a song that runs out of what has arrived says it is waiting', async () => {
    const output = makeWebOutput()
    const events: Array<AudioEvent['_tag']> = []
    output.listen(event => events.push(event._tag))
    const { element } = loadSaved(output)
    pendingBlob.resolve(Option.none())
    await Promise.resolve()

    element.dispatchEvent(new Event('waiting'))
    expect(events).toContain('Waiting')
  })

  // Loads a song whose play() ends with the browser's `reason`.
  const loadUntil = (reason: string): Promise<void> => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(
      new DOMException('', reason),
    )
    const loading = makeWebOutput().load(
      'https://wrens.example/a',
      nowPlaying,
      {
        hasPrevious: false,
        hasNext: false,
      },
    )
    pendingBlob.resolve(Option.none())
    return loading
  }

  test('a song cut short by a pause or a skip hasn’t failed; an unplayable one has', async () => {
    await expect(loadUntil('AbortError')).resolves.toBeUndefined()
    await expect(loadUntil('NotSupportedError')).rejects.toThrow()
  })
})
