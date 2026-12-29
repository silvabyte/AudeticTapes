import { Effect, Option } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { decodeCatalog } from '@audetic/open-doors'

import catalogV03 from '../packages/open-doors/fixtures/catalog-v0.3.json' with { type: 'json' }
import catalogV05 from '../packages/open-doors/fixtures/catalog-v0.5.json' with { type: 'json' }
import catalogJson from '../packages/open-doors/fixtures/catalog.json' with { type: 'json' }
import manifestV05 from '../packages/open-doors/fixtures/manifest-v0.5.json' with { type: 'json' }
import manifestFixture from '../packages/open-doors/fixtures/manifest.json' with { type: 'json' }
import { readCatalogEvolution } from './evolution'
import { loadCard, readCard, toSite, withoutLenientFields } from './site'

const origin = 'https://wrens.example'
const catalogFixture = decodeCatalog(catalogJson)

const manifest = (fields: Record<string, unknown>) => ({
  v: 1,
  name: 'Wrens',
  tagline: 'Songs from the coast',
  url: origin,
  catalog: `${origin}/api/catalog`,
  feed: `${origin}/feed.xml`,
  neighbors: [],
  evolution: false,
  software: { name: 'audetic-takes', version: '0.5.0' },
  ...fields,
})

describe('reading a site’s card from its manifest', () => {
  test('reads the Open Doors fixture', () => {
    const card = readCard(manifestFixture.url, manifestFixture)
    expect(Option.map(card, ({ name }) => name)).toEqual(
      Option.some(manifestFixture.name),
    )
  })

  test('only needs the software name and the site’s name', () => {
    expect(
      readCard(origin, {
        name: 'Wrens',
        software: { name: 'audetic-takes' },
      }),
    ).toEqual(
      Option.some({
        origin,
        name: 'Wrens',
        tagline: '',
        maybeCatalogUrl: Option.none(),
        neighbors: [],
        evolution: false,
        maybeSoftwareVersion: Option.none(),
      }),
    )
  })

  test('isn’t fooled by other software at the same path', () => {
    expect(
      readCard(origin, manifest({ software: { name: 'something-else' } })),
    ).toEqual(Option.none())
    expect(readCard(origin, manifest({ name: 7 }))).toEqual(Option.none())
    expect(readCard(origin, 'nope')).toEqual(Option.none())
  })

  test('keeps the neighbors it can read, once each, never the site itself', () => {
    const card = readCard(
      origin,
      manifest({
        neighbors: [
          { origin: 'https://moth.example/', name: 'Moth' },
          { origin: 'https://MOTH.example', name: 'Moth again' },
          { origin, name: 'Wrens' },
          { origin: 'not a url', name: 'Broken' },
          { name: 'No origin' },
          'https://lark.example',
          { origin: 'https://lark.example' },
        ],
      }),
    )
    expect(Option.map(card, ({ neighbors }) => neighbors)).toEqual(
      Option.some([
        { origin: 'https://moth.example', name: 'Moth' },
        { origin: 'https://lark.example', name: 'lark.example' },
      ]),
    )
  })

  test('a neighbors field that isn’t a list counts as none', () => {
    expect(
      Option.map(
        readCard(origin, manifest({ neighbors: { moth: true } })),
        ({ neighbors }) => neighbors,
      ),
    ).toEqual(Option.some([]))
  })
})

describe('a site with Evolution', () => {
  test('carries each song’s shared takes and says it has Evolution', () => {
    const json = {
      ...catalogJson,
      singles: [
        ...catalogFixture.singles,
        {
          _tag: 'Playable',
          songId: 'undertow',
          takeId: 'take-7',
          title: 'Undertow',
          maybeDurationMs: null,
          evolution: [{ takeId: 'take-1', number: 1 }],
        },
      ],
    }
    const site = toSite(
      origin,
      Option.none(),
      {
        ...catalogFixture,
        singles: [
          ...catalogFixture.singles,
          {
            _tag: 'Playable',
            songId: 'undertow',
            takeId: 'take-7',
            title: 'Undertow',
            maybeDurationMs: null,
          },
        ],
      },
      readCatalogEvolution(json),
    )
    expect(site.evolution).toBe(true)
    const undertow = site.singles.find(track => track.songId === 'undertow')
    expect(undertow?.evolution.map(take => take.takeId)).toEqual(['take-1'])
  })

  test('a site without it reads as before', () => {
    const site = toSite(origin, Option.none(), catalogFixture)
    expect(site.evolution).toBe(false)
    expect(site.neighbors).toEqual([])
  })
})

describe('the Takes v0.5 contract fixtures', () => {
  test('the manifest’s neighbors and Evolution flag', () => {
    const card = Option.getOrThrow(readCard(manifestV05.url, manifestV05))
    expect(card.neighbors).toEqual([
      { origin: 'https://mara.band', name: 'Mara' },
      { origin: 'https://lowtide.workers.dev', name: 'Low Tide' },
    ])
    expect(card.evolution).toBe(true)
    expect(card.maybeSoftwareVersion).toEqual(Option.some('0.5.0'))
  })

  test('the catalog’s Evolution, oldest take first', () => {
    const site = toSite(
      manifestV05.url,
      readCard(manifestV05.url, manifestV05),
      decodeCatalog(withoutLenientFields(catalogV05)),
      readCatalogEvolution(catalogV05),
    )
    const harbor = site.albums[0]?.tracks[0]
    expect(harbor?.evolution).toMatchObject([
      {
        takeId: 'take-1',
        number: 1,
        maybeLinerNote: Option.some(
          'Voice memo on the ferry, first verse only.',
        ),
        isPrimary: false,
      },
      { takeId: 'take-3', number: 3, isPrimary: true },
    ])
    expect(site.singles[0]?.evolution).toEqual([])
  })

  test('a malformed take or neighbor costs only itself, not the site', () => {
    const broken = {
      ...catalogV05,
      neighbors: [{ origin: 42 }],
      singles: [
        {
          ...catalogV05.singles[0],
          evolution: [{ takeId: 'take-9', number: 'nine', recordedAt: null }],
        },
      ],
    }
    expect(() => decodeCatalog(broken)).toThrow()
    const catalog = decodeCatalog(withoutLenientFields(broken))
    expect(catalog.singles).toHaveLength(1)
    expect(readCatalogEvolution(broken).get('song-3')).toMatchObject([
      { takeId: 'take-9', number: 1 },
    ])
  })
})

describe('names from a manifest', () => {
  test('are one clean line, never disguised by bidi or control characters', () => {
    const card = Option.getOrThrow(
      readCard(
        origin,
        manifest({
          name: 'Wrens\u202E\n  official',
          neighbors: [{ origin: 'https://moth.example', name: '\u0007 ' }],
        }),
      ),
    )
    expect(card.name).toBe('Wrens official')
    expect(card.neighbors).toEqual([
      { origin: 'https://moth.example', name: 'moth.example' },
    ])
  })
})

describe('Explore’s card for a neighbor', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const serve = (routes: Record<string, unknown>) =>
    vi.stubGlobal('fetch', (url: string) =>
      Promise.resolve(
        url in routes
          ? new Response(JSON.stringify(routes[url]))
          : new Response('', { status: 404 }),
      ),
    )

  test('a site older than Open Doors v0.4 is read from its catalog', async () => {
    serve({ [`${origin}/api/catalog`]: catalogV03 })
    const card = await Effect.runPromise(loadCard(origin))
    expect(card.origin).toBe(origin)
    expect(card.name).toBe('The Wrens')
    expect(card.neighbors).toEqual([])
  })

  test('a site with neither says why', async () => {
    serve({})
    await expect(Effect.runPromise(loadCard(origin))).rejects.toThrow(
      'isn’t an Audetic Takes site',
    )
  })

  test('a site that doesn’t answer is asked once, not for its catalog too', async () => {
    const fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')))
    vi.stubGlobal('fetch', fetch)
    await expect(Effect.runPromise(loadCard(origin))).rejects.toThrow(
      'can’t be reached',
    )
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
