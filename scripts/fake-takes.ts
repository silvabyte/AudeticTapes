// A small Audetic Takes network on this computer, for trying Tapes without
// real artists: three sites that speak Open Doors as Takes v0.5 does, with
// Neighbors (a mutual pair and a second hop) and an Evolution tape.
//
//   bun scripts/fake-takes.ts            # serves on ports 8701-8703
//
// Then follow http://localhost:8701 in Tapes (`bun run dev`). On an Android
// emulator or phone, forward the ports first so the app's localhost reaches
// them (debug builds allow plain http to localhost):
//
//   for port in 8701 8702 8703; do adb reverse tcp:$port tcp:$port; done
//
// Audio is generated once (sine tones) into .fake-takes/ and served with
// Range support and CORS, like a real site: WebM/Opus with ffmpeg, plain WAV
// without it (CI runners), so the sites always start.

import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const CACHE = join(import.meta.dir, '..', '.fake-takes')

interface Take {
  readonly takeId: string
  readonly number: number
  readonly seconds: number
  readonly hz: number
  readonly linerNote: string | null
  readonly recordedAt: number
}

interface Song {
  readonly songId: string
  readonly title: string
  readonly primary: Take
  readonly evolution: ReadonlyArray<Take>
  readonly releasedAt: number | null
  readonly isTeaser?: boolean
}

interface FakeSite {
  readonly port: number
  readonly name: string
  readonly tagline: string
  readonly neighbors: ReadonlyArray<number>
  readonly album: { readonly id: string; readonly title: string }
  readonly songs: ReadonlyArray<Song>
}

const DAY = 24 * 60 * 60 * 1000
const now = Date.now()

const take = (
  takeId: string,
  number: number,
  hz: number,
  daysAgo: number,
  linerNote: string | null = null,
  seconds = 20,
): Take => ({
  takeId,
  number,
  seconds,
  hz,
  linerNote,
  recordedAt: now - daysAgo * DAY,
})

const SITES: ReadonlyArray<FakeSite> = [
  {
    port: 8701,
    name: 'The Wrens',
    tagline: 'Songs from the harbour',
    neighbors: [8702],
    album: { id: 'tidelines', title: 'Tidelines' },
    songs: [
      {
        songId: 'harbor-lights',
        title: 'Harbor Lights',
        primary: take('w-hl-3', 3, 330, 40),
        evolution: [
          take('w-hl-1', 1, 220, 90, 'Phone demo, kitchen table.'),
          take('w-hl-2', 2, 262, 60, 'Slower, with the harmonium.'),
          take('w-hl-3', 3, 330, 40, 'The one on the record.'),
        ],
        releasedAt: now - 3 * DAY,
      },
      {
        songId: 'undertow',
        title: 'Undertow',
        primary: take('w-ut-1', 1, 392, 20),
        evolution: [],
        releasedAt: now - 20 * DAY,
      },
      {
        songId: 'sea-glass',
        title: 'Sea Glass Heart',
        primary: take('w-sg-1', 1, 440, 5),
        evolution: [],
        releasedAt: null,
        isTeaser: true,
      },
    ],
  },
  {
    port: 8702,
    name: 'Moth Choir',
    tagline: 'Night music for small rooms',
    neighbors: [8701, 8703],
    album: { id: 'lanterns', title: 'Lanterns' },
    songs: [
      {
        songId: 'lantern',
        title: 'Lantern',
        primary: take('m-l-1', 1, 494, 15),
        evolution: [],
        releasedAt: now - 10 * DAY,
      },
    ],
  },
  {
    port: 8703,
    name: 'Lark & Low',
    tagline: 'Two voices, one porch',
    neighbors: [8702],
    album: { id: 'porch', title: 'Porch Songs' },
    songs: [
      {
        songId: 'porch-light',
        title: 'Porch Light',
        primary: take('l-p-1', 1, 523, 8),
        evolution: [],
        releasedAt: now - 2 * DAY,
      },
    ],
  },
]

const originOf = (port: number): string => `http://localhost:${port}`

const allTakes = (site: FakeSite): ReadonlyArray<Take> =>
  site.songs.flatMap(song => [song.primary, ...song.evolution])

const HAS_FFMPEG = Bun.which('ffmpeg') !== null
const AUDIO_EXTENSION = HAS_FFMPEG ? 'webm' : 'wav'
const AUDIO_TYPE = HAS_FFMPEG ? 'audio/webm' : 'audio/wav'

const audioFile = (item: Take): string =>
  join(CACHE, `${item.takeId}.${AUDIO_EXTENSION}`)

// 16-bit mono PCM at 8 kHz: about 16 KB a second, plenty for a test tone.
const writeWav = (path: string, hz: number, seconds: number): void => {
  const rate = 8000
  const samples = rate * seconds
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + samples * 2, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(rate, 24)
  buffer.writeUInt32LE(rate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples * 2, 40)
  for (let index = 0; index < samples; index++) {
    const value = Math.sin((2 * Math.PI * hz * index) / rate) * 0.2 * 32767
    buffer.writeInt16LE(Math.round(value), 44 + index * 2)
  }
  writeFileSync(path, buffer)
}

const ensureAudio = async (item: Take): Promise<void> => {
  if (existsSync(audioFile(item))) {
    return
  }
  if (!HAS_FFMPEG) {
    writeWav(audioFile(item), item.hz, item.seconds)
    return
  }
  const ffmpeg = Bun.spawn(
    [
      'ffmpeg',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${item.hz}:duration=${item.seconds}`,
      '-af',
      'volume=0.2',
      '-c:a',
      'libopus',
      '-b:a',
      '48k',
      '-y',
      audioFile(item),
    ],
    { stderr: 'inherit' },
  )
  if ((await ffmpeg.exited) !== 0) {
    throw new Error(`ffmpeg failed for ${item.takeId}`)
  }
}

const json = (body: unknown, extra: HeadersInit = {}): Response =>
  new Response(JSON.stringify(body, null, 2), {
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=60',
      ...extra,
    },
  })

const manifest = (site: FakeSite) => ({
  v: 1,
  name: site.name,
  tagline: site.tagline,
  url: originOf(site.port),
  catalog: `${originOf(site.port)}/api/catalog`,
  feed: `${originOf(site.port)}/feed.xml`,
  neighbors: site.neighbors.map(port => ({
    origin: originOf(port),
    name: SITES.find(other => other.port === port)?.name ?? 'A neighbor',
  })),
  evolution: site.songs.some(song => song.evolution.length > 0),
  software: { name: 'audetic-takes', version: '0.5.0' },
})

const catalogTrack = (song: Song) =>
  song.isTeaser === true
    ? { _tag: 'ComingSoon', songId: song.songId, title: song.title }
    : {
        _tag: 'Playable',
        songId: song.songId,
        takeId: song.primary.takeId,
        title: song.title,
        maybeDurationMs: song.primary.seconds * 1000,
        maybeReleasedAt: song.releasedAt,
        ...(song.evolution.length > 0
          ? {
              evolution: song.evolution.map(item => ({
                takeId: item.takeId,
                number: item.number,
                recordedAt: item.recordedAt,
                maybeDurationMs: item.seconds * 1000,
                maybeLinerNote: item.linerNote,
                isPrimary: item.takeId === song.primary.takeId,
              })),
            }
          : {}),
      }

const catalog = (site: FakeSite) => ({
  profile: { name: site.name, tagline: site.tagline },
  albums: [
    {
      album: { id: site.album.id, title: site.album.title, createdAt: now },
      tracks: site.songs.map(catalogTrack),
    },
  ],
  singles: [],
})

const audioResponse = (request: Request, path: string): Response => {
  const size = statSync(path).size
  const base = {
    'content-type': AUDIO_TYPE,
    'accept-ranges': 'bytes',
    'access-control-allow-origin': '*',
    'access-control-expose-headers':
      'Content-Range, Content-Length, Accept-Ranges',
    'cache-control': 'public, max-age=31536000, immutable',
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '')
  if (range === null) {
    return new Response(Bun.file(path), {
      headers: { ...base, 'content-length': `${size}` },
    })
  }
  const start = range[1] === '' ? 0 : Number(range[1])
  const end = range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1)
  return new Response(Bun.file(path).slice(start, end + 1), {
    status: 206,
    headers: {
      ...base,
      'content-length': `${end - start + 1}`,
      'content-range': `bytes ${start}-${end}/${size}`,
    },
  })
}

const handler = (site: FakeSite) => (request: Request) => {
  const url = new URL(request.url)
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'range',
      },
    })
  }
  if (url.pathname === '/.well-known/audetic.json') {
    return json(manifest(site))
  }
  if (url.pathname === '/api/catalog') {
    return json(catalog(site))
  }
  const takeAudio = /^\/api\/takes\/([^/]+)\/audio$/.exec(url.pathname)
  if (takeAudio !== null) {
    const item = allTakes(site).find(
      candidate => candidate.takeId === decodeURIComponent(takeAudio[1] ?? ''),
    )
    return item === undefined
      ? new Response('Not found', { status: 404 })
      : audioResponse(request, audioFile(item))
  }
  const songAudio = /^\/listen\/([^/]+)\/audio$/.exec(url.pathname)
  if (songAudio !== null) {
    const song = site.songs.find(
      candidate => candidate.songId === decodeURIComponent(songAudio[1] ?? ''),
    )
    return song === undefined || song.isTeaser === true
      ? new Response('Not found', { status: 404 })
      : Response.redirect(
          `${originOf(site.port)}/api/takes/${song.primary.takeId}/audio`,
          302,
        )
  }
  return new Response(
    `${site.name}: a fake Audetic Takes site for trying Tapes.`,
    { headers: { 'content-type': 'text/plain' } },
  )
}

mkdirSync(CACHE, { recursive: true })
await Promise.all(SITES.flatMap(allTakes).map(ensureAudio))
for (const site of SITES) {
  Bun.serve({ port: site.port, fetch: handler(site) })
  console.log(`${site.name.padEnd(12)} ${originOf(site.port)}`)
}
