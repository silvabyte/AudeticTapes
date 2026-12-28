// Shared fixtures for the app's story, scene and derivation tests.

import { Option } from 'effect'
import { modifyFields } from 'foldkit/struct'
import { fromString } from 'foldkit/url'

import { Edit, applyEdits } from '../edits'
import { Message } from '../message'
import { type Model, SiteData } from '../model'
import { freshDevice } from '../shared/device'
import { type Op } from '../shared/shelf'
import { type Site, type SiteTrack } from '../site'
import { init, update } from '../update'

export const DAY = 24 * 60 * 60 * 1000
export const NOW = Date.UTC(2026, 11, 1)

export const wrens = 'https://wrens.example'
export const moth = 'https://moth.example'
export const lark = 'https://lark.example'

export const track = (
  songId: string,
  maybeReleasedAt: Option.Option<number>,
  isPlayable = true,
): SiteTrack => ({
  songId,
  title: `Song ${songId}`,
  maybeTakeId: isPlayable ? Option.some(`take-${songId}`) : Option.none(),
  maybeDurationMs: Option.some(180_000),
  maybeReleasedAt,
  evolution: [],
})

export const site = (
  origin: string,
  name: string,
  neighbors: ReadonlyArray<{ origin: string; name: string }>,
  singles: ReadonlyArray<SiteTrack> = [],
): Site => ({
  origin,
  name,
  tagline: '',
  neighbors,
  evolution: false,
  maybeSoftwareVersion: Option.some('0.4.0'),
  albums: [],
  singles,
})

export const opsOf = (
  edits: ReadonlyArray<Edit>,
  nowMs = NOW,
): ReadonlyArray<Op> =>
  applyEdits(freshDevice('d'.repeat(22)), edits, nowMs).state.ops

export const followOps = (
  follows: ReadonlyArray<{ origin: string; name: string }>,
  nowMs = NOW,
): ReadonlyArray<Op> =>
  opsOf(
    Array.from(follows, follow => Edit.Follow(follow)),
    nowMs,
  )

export const initAt = (href: string): Model =>
  init(Option.getOrThrow(fromString(href))).model

// A booted model: device storage answered with these ops and no Locker.
export const booted = (
  href: string,
  ops: ReadonlyArray<Op> = [],
  sites: ReadonlyArray<Site> = [],
): Model =>
  modifyFields(
    update(
      initAt(href),
      Message.SucceededLoadDevice({
        device: { ops, isDurable: true, maybeLocker: Option.none() },
      }),
    ).model,
    {
      sites: current =>
        sites.reduce(
          (acc, loaded) => ({
            ...acc,
            [loaded.origin]: SiteData.Success({ data: loaded }),
          }),
          current,
        ),
    },
  )
