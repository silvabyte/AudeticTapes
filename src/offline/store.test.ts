import { Option } from 'effect'
import { beforeEach, describe, expect, test, vi } from 'vitest'

// The Android shell: audio lives in app files, the list of tapes in IndexedDB.
const device = vi.hoisted(() => {
  const records: Array<string> = []
  const swept: Array<string> = []
  // Removals wait here until the test lets them through.
  const removals: Array<() => void> = []
  return { files: new Set<string>(), records, swept, removals }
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
    removeDownload: ({ url }: { url: string }) =>
      new Promise<void>(resolve => {
        device.removals.push(() => {
          device.files.delete(url)
          resolve()
        })
      }),
    download: async ({ url }: { url: string }) => {
      device.files.add(url)
      return { bytes: 1000 }
    },
  },
}))

vi.mock('../idb', () => ({
  connectTo: () => async () => device.records,
}))

const { encodeTape, listTapes, removeAudio, saveAudio } =
  await import('./store')

// One turn of the event loop: whatever was ready to run has run. Not a wait
// on the clock.
const everythingQueued = (): Promise<void> =>
  new Promise(resolve => {
    setTimeout(resolve)
  })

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
    device.removals = []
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

  test('a song saved before the saved tapes were read isn’t taken for a leftover', async () => {
    // The fan tapped Save the moment the app opened: the song is here, and
    // its tape isn't among the ones the clean-up goes by.
    device.files = new Set([src('a'), src('b'), src('left-behind')])
    const early = saveAudio(src('just-asked-for'), 43)
    await listTapes()
    await early
    // NOTE: A save waits for the clean-up, so this one ends after it.
    await saveAudio(src('c'), 44)
    expect(device.swept).toEqual([src('left-behind')])
    expect(device.files.has(src('just-asked-for'))).toBe(true)
  })

  test('a song asked for again while it is being removed is saved after the removal', async () => {
    device.files = new Set([src('a')])
    const removal = removeAudio(src('a'))
    // Another tape with the same song is saved in that moment.
    const save = saveAudio(src('a'), 43)
    // The removal finishes only after the save has had every chance to go
    // ahead of it.
    await everythingQueued()
    device.removals.forEach(finish => finish())
    await removal
    await save
    expect(device.files.has(src('a'))).toBe(true)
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
