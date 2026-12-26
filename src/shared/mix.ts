// A mixtape: a fan's playlist across many Audetic Takes sites. It names songs
// (site origin + song id), never takes, so it keeps working when an artist
// picks a new primary take. It travels inside a URL fragment
// (https://tapes.audetic.link/m#<code>), which browsers never send to a
// server, so nobody stores it and any client can play it.
//
// The text form ("M1") is one record per line. Sites are listed once and
// entries name them by index, so a 20-song mix from three artists stays
// short. Readers skip record kinds they don't know, which is how `f` (the
// curators a mix was passed through) was added without a new version.
//
//   M1
//   t Night drives        title
//   c jo                  curator
//   f sam                 passed on by (oldest first, optional, repeatable)
//   s https://a.example   site 0
//   e 0 song-1            entry: site index, song id

import { Array, Option, Result, Schema, String, pipe } from 'effect'

import { decodeText, encodeText } from './base64url'
import { normalizeOrigin } from './origin'

export const MixEntry = Schema.Struct({
  site: Schema.String,
  song: Schema.String,
})
export type MixEntry = typeof MixEntry.Type

export const Mix = Schema.Struct({
  title: Schema.String,
  curator: Schema.String,
  passedBy: Schema.Array(Schema.String),
  entries: Schema.Array(MixEntry),
})
export type Mix = typeof Mix.Type

const MAGIC = 'M1'

export const MAX_ENTRIES = 200
export const MAX_TITLE_LENGTH = 80
export const MAX_CURATOR_LENGTH = 40

// Free text must stay on its line.
const clean = (text: string): string => text.replace(/[\r\n]+/g, ' ').trim()

// NOTE: Song ids are URL-safe today (UUIDs). Escaping spaces keeps an entry
// line splittable on its one space even if a site ever uses other ids.
const escapeSong = (song: string): string =>
  song.replaceAll('%', '%25').replaceAll(' ', '%20')
const unescapeSong = (song: string): string =>
  song.replaceAll('%20', ' ').replaceAll('%25', '%')

export const toText = (mix: Mix): string => {
  const sites = Array.dedupe(Array.map(mix.entries, entry => entry.site))
  const lines = [
    MAGIC,
    `t ${clean(mix.title)}`,
    `c ${clean(mix.curator)}`,
    ...Array.map(mix.passedBy, curator => `f ${clean(curator)}`),
    ...Array.map(sites, site => `s ${clean(site)}`),
    ...Array.map(
      mix.entries,
      entry =>
        `e ${sites.indexOf(entry.site)} ${escapeSong(clean(entry.song))}`,
    ),
  ]
  return `${Array.join(lines, '\n')}\n`
}

interface Draft {
  readonly title: string
  readonly curator: string
  readonly passedBy: ReadonlyArray<string>
  readonly sites: ReadonlyArray<string>
  readonly entries: ReadonlyArray<MixEntry>
}

const emptyDraft: Draft = {
  title: '',
  curator: '',
  passedBy: [],
  sites: [],
  entries: [],
}

const readLine = (
  draft: Result.Result<Draft, string>,
  line: string,
): Result.Result<Draft, string> =>
  Result.flatMap(draft, current => {
    if (line.length < 2 || line[1] !== ' ') {
      return Result.succeed(current)
    }
    const rest = line.slice(2)
    const kind = line[0]
    if (kind === 't') {
      return Result.succeed({ ...current, title: rest })
    }
    if (kind === 'c') {
      return Result.succeed({ ...current, curator: rest })
    }
    if (kind === 'f') {
      return Result.succeed({
        ...current,
        passedBy: [...current.passedBy, rest],
      })
    }
    if (kind === 's') {
      return Option.match(normalizeOrigin(rest), {
        onNone: () => Result.fail(`Not a site: ${rest}`),
        onSome: site =>
          Result.succeed({ ...current, sites: [...current.sites, site] }),
      })
    }
    if (kind === 'e') {
      const [index = '', song = '', ...extra] = String.split(rest, ' ')
      const maybeSite = /^\d+$/.test(index)
        ? Array.get(current.sites, globalThis.Number(index))
        : Option.none()
      return Option.match(maybeSite, {
        onNone: () => Result.fail(`Bad entry: ${line}`),
        onSome: site =>
          song === '' || Array.isArrayNonEmpty(extra)
            ? Result.fail(`Bad entry: ${line}`)
            : Result.succeed({
                ...current,
                entries: [
                  ...current.entries,
                  { site, song: unescapeSong(song) },
                ],
              }),
      })
    }
    return Result.succeed(current)
  })

export const fromText = (text: string): Result.Result<Mix, string> => {
  const [first, ...rest] = String.split(text.replaceAll('\r', ''), '\n')
  if (first !== MAGIC) {
    return Result.fail('Not a mix this app can read.')
  }
  return pipe(
    Array.reduce(rest, Result.succeed<Draft>(emptyDraft), readLine),
    Result.flatMap(draft =>
      draft.entries.length > MAX_ENTRIES
        ? Result.fail(`A mix holds at most ${MAX_ENTRIES} songs.`)
        : Result.succeed({
            title: draft.title.slice(0, MAX_TITLE_LENGTH),
            curator: draft.curator.slice(0, MAX_CURATOR_LENGTH),
            passedBy: draft.passedBy,
            entries: draft.entries,
          }),
    ),
  )
}

export const toCode = (mix: Mix): string => encodeText(toText(mix))

export const fromCode = (code: string): Result.Result<Mix, string> =>
  Option.match(decodeText(code.trim()), {
    onNone: () => Result.fail('This mix link is damaged.'),
    onSome: fromText,
  })

export const sitesOf = (mix: Mix): ReadonlyArray<string> =>
  Array.dedupe(Array.map(mix.entries, entry => entry.site))

// Passing the aux: the copy is yours, and remembers who handed it to you.
export const fork = (mix: Mix, curator: string): Mix => ({
  ...mix,
  curator,
  passedBy: String.isEmpty(mix.curator)
    ? mix.passedBy
    : [...mix.passedBy, mix.curator],
})
