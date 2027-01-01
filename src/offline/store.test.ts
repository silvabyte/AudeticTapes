import { Option } from 'effect'
import { beforeEach, describe, expect, test, vi } from 'vitest'

// The Android shell: audio lives in app files, the list of tapes in IndexedDB.
const device = vi.hoisted(() => {
  const records: Array<string> = []
  const swept: Array<string> = []
  return { files: new Set<string>(), records, swept }
})

vi.mock('../audio/plugin', () => ({
  hasNativeAudio: () => true,
  TapesAudio: {
    hasDownload: async ({ url }: { url: string }) => ({
      present: device.files.has(url),
    }),
    // Deletes what isn't kept, and says what it deleted.
    sweepDownloads: async ({ keep }: { keep: ReadonlyArray<string> }) => {
      device.files.forEach(url => {
        if (!keep.includes(url)) {
          device.files.delete(url)
          device.swept.push(url)
        }
      })
    },
    download: async ({ url }: { url: string }) => {
      device.files.add(url)
      return { bytes: 1000 }
    },
  },
}))

vi.mock('../idb', () => ({
  connectTo: () => async () => device.records,
}))

const { encodeTape, listTapes, saveAudio } = await import('./store')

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
    device.swept = []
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

  test('audio no saved tape lists is cleared out when the app starts', async () => {
    device.files = new Set([src('a'), src('b'), src('left-behind')])
    const [tape] = await listTapes()
    await saveAudio(src('c'), 43)
    expect(tape?.isComplete).toBe(true)
    expect(device.swept).toEqual([src('left-behind')])
    expect(device.files).toEqual(new Set([src('a'), src('b'), src('c')]))
  })

  test('nothing is cleared out while a saved tape can’t be read', async () => {
    device.files = new Set([src('a'), src('from-a-newer-version')])
    device.records = [...device.records, '{"ref":"newer","format":2}']
    await listTapes()
    await saveAudio(src('c'), 43)
    expect(device.swept).toEqual([])
  })

  test('a tape whose audio is gone (a restored phone) needs saving again', async () => {
    device.files = new Set([src('a')])
    const [tape] = await listTapes()
    expect(tape?.isComplete).toBe(false)
  })
})
