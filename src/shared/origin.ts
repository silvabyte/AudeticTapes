// A Takes site is named by its origin alone (scheme, host and port). Fans
// paste all sorts of things: a bare host, a song link, a trailing slash.
// Every way in goes through normalizeOrigin, so one site is one key.

import { Option } from 'effect'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

const parseUrl = Option.liftThrowable((text: string) => new URL(text))

export const normalizeOrigin = (input: string): Option.Option<string> => {
  const trimmed = input.trim()
  if (trimmed === '') {
    return Option.none()
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`
  return Option.flatMap(parseUrl(withScheme), url => {
    const isLocal = LOCAL_HOSTS.has(url.hostname)
    const isPublicHttps =
      url.protocol === 'https:' && url.hostname.includes('.')
    const isLocalDev =
      isLocal && (url.protocol === 'http:' || url.protocol === 'https:')
    // NOTE: "wrens.example." (a fully qualified name) is the same site as
    // "wrens.example"; without this it would be a second key for it.
    const origin = url.origin.replace(/\.(?=(?::\d+)?$)/, '')
    return isPublicHttps || isLocalDev ? Option.some(origin) : Option.none()
  })
}

export const hostOf = (origin: string): string =>
  Option.getOrElse(
    Option.map(parseUrl(origin), url => url.host),
    () => origin,
  )
