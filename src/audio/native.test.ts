import { beforeEach, describe, expect, test, vi } from 'vitest'

import { type NativeAudioEvent } from './plugin'

const plugin = vi.hoisted(() => ({
  listener: { current: (_event: NativeAudioEvent): void => undefined },
  load: vi.fn(() => Promise.resolve()),
  play: vi.fn(() => Promise.resolve()),
  pause: vi.fn(() => Promise.resolve()),
  seek: vi.fn(() => Promise.resolve()),
  stop: vi.fn(() => Promise.resolve()),
}))

vi.mock('./plugin', () => ({
  NOTHING_LOADED: 'NOTHING_LOADED',
  TapesAudio: {
    load: plugin.load,
    play: plugin.play,
    pause: plugin.pause,
    seek: plugin.seek,
    stop: plugin.stop,
    addListener: (
      _name: string,
      listener: (event: NativeAudioEvent) => void,
    ) => {
      plugin.listener.current = listener
      return Promise.resolve({ remove: () => Promise.resolve() })
    },
  },
}))

const { makeNativeOutput } = await import('./native')

const nowPlaying = {
  title: 'Undertow',
  artist: 'The Wrens',
  album: 'Tidelines',
  knownDurationMs: 20_000,
}
const transport = { hasPrevious: false, hasNext: true }
const src = 'https://wrens.example/api/takes/w-ut-1/audio'

const nothingLoaded = () =>
  Promise.reject(
    Object.assign(new Error('Nothing is loaded.'), { code: 'NOTHING_LOADED' }),
  )

beforeEach(() => {
  vi.clearAllMocks()
})

describe('the Android audio output', () => {
  test('▶ loads the song again where it was when Android dropped it', async () => {
    const output = makeNativeOutput()
    const events: Array<string> = []
    output.listen(event => events.push(event._tag))
    await output.load(src, nowPlaying, transport)
    plugin.listener.current({ type: 'time', positionMs: 7_500 })
    plugin.play.mockImplementationOnce(nothingLoaded)

    await output.resume()

    expect(plugin.load).toHaveBeenCalledTimes(2)
    expect(plugin.load).toHaveBeenLastCalledWith(
      expect.objectContaining({ src, title: 'Undertow', hasNext: true }),
    )
    expect(plugin.seek).toHaveBeenCalledWith({ positionMs: 7_500 })
    expect(events).toEqual(['Time'])
  })

  test('a seek made while the song was dropped is where it comes back', async () => {
    const output = makeNativeOutput()
    await output.load(src, nowPlaying, transport)
    plugin.listener.current({ type: 'time', positionMs: 7_500 })
    output.seek(12_000)
    plugin.play.mockImplementationOnce(nothingLoaded)

    await output.resume()

    expect(plugin.seek).toHaveBeenLastCalledWith({ positionMs: 12_000 })
  })

  test('other failures still reach the player', async () => {
    const output = makeNativeOutput()
    await output.load(src, nowPlaying, transport)
    plugin.play.mockImplementationOnce(() =>
      Promise.reject(new Error('offline')),
    )

    await expect(output.resume()).rejects.toThrow('offline')
    expect(plugin.load).toHaveBeenCalledTimes(1)
  })

  test('after Close there is nothing to load again', async () => {
    const output = makeNativeOutput()
    await output.load(src, nowPlaying, transport)
    output.stop()
    plugin.play.mockImplementationOnce(nothingLoaded)

    await expect(output.resume()).rejects.toMatchObject({
      code: 'NOTHING_LOADED',
    })
    expect(plugin.load).toHaveBeenCalledTimes(1)
  })
})
