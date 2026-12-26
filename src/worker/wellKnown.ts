// The files that let the native shells open Tapes links (/m, /c) and share
// passkeys with the web app. Both are generated from optional settings, so a
// deploy without an Apple team or Android signing key still serves valid
// files that simply list no app.

import { Array, String, pipe } from 'effect'

export const APP_ID = 'link.audetic.tapes'

export const aasaPath = '/.well-known/apple-app-site-association'
export const assetLinksPath = '/.well-known/assetlinks.json'

export const isWellKnownPath = (pathname: string): boolean =>
  pathname === aasaPath || pathname === assetLinksPath

const APPLE_TEAM_ID = /^[A-Z0-9]{10}$/
const SHA256_FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/

export const appleAppSiteAssociation = (maybeTeamId: string | undefined) => {
  const teamId = (maybeTeamId ?? '').trim()
  const apps = APPLE_TEAM_ID.test(teamId) ? [`${teamId}.${APP_ID}`] : []
  return {
    applinks: {
      details: Array.map(apps, appId => ({
        appIDs: [appId],
        components: [
          { '/': '/m', comment: 'Mix links' },
          { '/': '/c', comment: 'Collect links from artists’ sites' },
          { '/': '/locker', comment: 'Locker pairing links' },
        ],
      })),
    },
    webcredentials: { apps },
  }
}

export const assetLinks = (maybeFingerprints: string | undefined) => {
  const fingerprints = pipe(
    String.split(maybeFingerprints ?? '', ','),
    Array.map(fingerprint => fingerprint.trim().toUpperCase()),
    Array.filter(fingerprint => SHA256_FINGERPRINT.test(fingerprint)),
  )
  return Array.isArrayEmpty(fingerprints)
    ? []
    : [
        {
          relation: [
            'delegate_permission/common.handle_all_urls',
            'delegate_permission/common.get_login_creds',
          ],
          target: {
            namespace: 'android_app',
            package_name: APP_ID,
            sha256_cert_fingerprints: fingerprints,
          },
        },
      ]
}

const jsonFile = (body: unknown): Response =>
  new Response(JSON.stringify(body, null, 2), {
    headers: {
      'content-type': 'application/json',
      'cache-control': 'public, max-age=3600',
      'access-control-allow-origin': '*',
    },
  })

export const wellKnownResponse = (
  pathname: string,
  env: {
    readonly APPLE_TEAM_ID?: string
    readonly ANDROID_SHA256_FINGERPRINTS?: string
  },
): Response =>
  pathname === aasaPath
    ? jsonFile(appleAppSiteAssociation(env.APPLE_TEAM_ID))
    : jsonFile(assetLinks(env.ANDROID_SHA256_FINGERPRINTS))
