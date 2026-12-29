import { Option } from 'effect'
import { beforeEach, describe, expect, test, vi } from 'vitest'

// The Android shell: audio lives in app files, the list of tapes in IndexedDB.
const device = vi.hoisted(() => {
  const records: Array<string> = []
  return { files: new Set<string>(), records }
})

vi.mock('../audio/plugin', () => ({
  hasNativeAudio: () => true,
  TapesAudio: {
    hasDownload: async ({ url }: { url: string }) => ({
      present: device.files.has(url),
    }),
  },
}))

vi.mock('../idb', () => ({
  connectTo: () => async () => device.records,
}))

const { encodeTape, listTapes } = await import('./store')

const src = (id: string): string =>
  `https://wrens.example/api/takes/${id}/audio`

const track = (id: string) => ({
  src: src(id),
  origin: 'https://wrens.example',
  songId: id,
  title: id,
  detail: 'Wrens',
  maybeDurationMs: Option.none(),
})

describe('the tapes saved on this device', () => {
  beforeEach(() => {
    device.files = new Set()
    device.records = [
      encodeTape({
        ref: 'https://wrens.example/album/tidelines',
        title: 'Tidelines',
        artist: 'Wrens',
        tracks: [track('a'), track('b')],
        bytes: 3000,
        savedAt: 42,
        isComplete: true,
      }),
    ]
  })

  test('a tape with all its audio is ready to play offline', async () => {
    device.files = new Set([src('a'), src('b')])
    const [tape] = await listTapes()
    expect(tape?.isComplete).toBe(true)
  })

  test('a tape whose audio is gone (a restored phone) needs saving again', async () => {
    device.files = new Set([src('a')])
    const [tape] = await listTapes()
    expect(tape?.isComplete).toBe(false)
  })
})
