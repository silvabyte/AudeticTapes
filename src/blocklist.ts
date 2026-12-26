// Sites Tapes won't load. This is the one central power in the system, so it
// is public, short and kept in this file: a site lands here only after a
// report (abuse, content that isn't the artist's to share). Artists' own
// sites are never affected by it; it only stops this app from opening them.

import { HashSet } from 'effect'

export const BLOCKED_ORIGINS: HashSet.HashSet<string> = HashSet.empty()

export const isBlocked = (origin: string): boolean =>
  HashSet.has(BLOCKED_ORIGINS, origin)

export const reportUrl =
  'https://github.com/silvabyte/AudeticTapes/issues/new?title=Report%20a%20site'
