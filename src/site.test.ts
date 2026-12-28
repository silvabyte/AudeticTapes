import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { decodeCatalog } from '@audetic/open-doors'

import catalogJson from '../packages/open-doors/fixtures/catalog.json' with { type: 'json' }
import manifestFixture from '../packages/open-doors/fixtures/manifest.json' with { type: 'json' }
import { readCatalogEvolution } from './evolution'
import { readCard, toSite } from './site'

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
