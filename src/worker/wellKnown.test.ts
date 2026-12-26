// @vitest-environment node

import { describe, expect, it } from 'vitest'

import { route } from './index'
import { fakeAssets, fakeD1 } from './testWorker'
import { aasaPath, assetLinksPath } from './wellKnown'

const fingerprint = Array.from({ length: 32 }, () => 'AB').join(':')

const get = (path: string, settings: Record<string, string> = {}) =>
  route(new Request(`https://tapes.audetic.link${path}`), {
    ASSETS: fakeAssets,
    DB: fakeD1(),
    ...settings,
  })

describe('native app links', () => {
  it('list the iOS app once a team is set', async () => {
    const response = await get(aasaPath, { APPLE_TEAM_ID: 'ABCDE12345' })
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(await response.json()).toMatchObject({
      applinks: {
        details: [
          {
            appIDs: ['ABCDE12345.link.audetic.tapes'],
            components: expect.arrayContaining([
              { '/': '/m', comment: 'Mix links' },
            ]),
          },
        ],
      },
      webcredentials: { apps: ['ABCDE12345.link.audetic.tapes'] },
    })
  })

  it('list no app until one is configured', async () => {
    expect(await (await get(aasaPath)).json()).toEqual({
      applinks: { details: [] },
      webcredentials: { apps: [] },
    })
    expect(await (await get(assetLinksPath)).json()).toEqual([])
  })

  it('list the Android app with valid fingerprints only', async () => {
    const response = await get(assetLinksPath, {
      ANDROID_SHA256_FINGERPRINTS: `${fingerprint.toLowerCase()}, nonsense`,
    })
    expect(await response.json()).toMatchObject([
      {
        target: {
          namespace: 'android_app',
          package_name: 'link.audetic.tapes',
          sha256_cert_fingerprints: [fingerprint],
        },
      },
    ])
  })
})
