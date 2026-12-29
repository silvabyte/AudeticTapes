import { Schema } from 'effect'
import { AsyncData } from 'foldkit'
import { defineTaggedUnion } from 'foldkit/schema'

import * as Player from './player'
import { AppRoute } from './route'
import { Mix } from './shared/mix'
import { Op } from './shared/shelf'
import { Tape } from './shared/tapeRef'
import { Site, SiteCard } from './site'

// SITES: every artist site the app has read this session, by origin.

export const SiteData = AsyncData.Schema(Site, Schema.String)
export type SiteData = typeof SiteData.schema.Type

// CARDS: sites read from their manifest alone, for the Explore webring walk.

export const CardData = AsyncData.Schema(SiteCard, Schema.String)
export type CardData = typeof CardData.schema.Type

// OFFLINE: tapes saved on this device, by tape ref. Never synced.

export const Download = defineTaggedUnion({
  // `done` tracks of `tracks` are saved so far, `bytes` in all.
  Saving: {
    title: Schema.String,
    artist: Schema.String,
    tracks: Schema.Array(Player.Track),
    done: Schema.Number,
    bytes: Schema.Number,
  },
  Saved: {
    title: Schema.String,
    artist: Schema.String,
    tracks: Schema.Array(Player.Track),
    bytes: Schema.Number,
    savedAt: Schema.Number,
  },
  // Stopped partway; Retry picks up at track `done`.
  Failed: {
    title: Schema.String,
    artist: Schema.String,
    tracks: Schema.Array(Player.Track),
    done: Schema.Number,
    bytes: Schema.Number,
    reason: Schema.String,
  },
})
export type Download = typeof Download.Type

// LOCKER

export const SyncState = defineTaggedUnion({
  Idle: {},
  // `isQueued`: something changed mid-sync, so sync again when it ends.
  Syncing: { isQueued: Schema.Boolean },
  Failed: { reason: Schema.String },
})
export type SyncState = typeof SyncState.Type

export const LockerStatus = defineTaggedUnion({
  // Device storage hasn't answered yet.
  Unknown: {},
  // This device keeps its shelf to itself.
  Off: {},
  Linked: {
    lockerId: Schema.String,
    pendingCount: Schema.Number,
    usedBytes: Schema.Number,
    maybeLastSyncedAt: Schema.Option(Schema.Number),
    sync: SyncState,
  },
})
export type LockerStatus = typeof LockerStatus.Type

// What the Locker screen is doing. The secret is held only while a pairing
// code or Locker card is on screen, and Redacted so dev tools never show it.
export const LockerFlow = defineTaggedUnion({
  Idle: {},
  Working: { label: Schema.String },
  Failed: { reason: Schema.String },
  Revealed: {
    pairingUrl: Schema.Redacted(Schema.String),
    recoveryCode: Schema.Redacted(Schema.String),
  },
  // A pairing link was opened: ask before joining its Locker.
  ConfirmPairing: { secret: Schema.Redacted(Schema.String) },
})
export type LockerFlow = typeof LockerFlow.Type

// SHARING

export const LinkShare = defineTaggedUnion({
  Idle: {},
  Sharing: {},
  Shared: {},
  Copied: {},
  Failed: { reason: Schema.String },
})
export type LinkShare = typeof LinkShare.Type

export const ShareOutcome = Schema.Literals(['Shared', 'Copied', 'Cancelled'])
export type ShareOutcome = typeof ShareOutcome.Type

// PAGES

export const MixLinkState = defineTaggedUnion({
  Ok: { code: Schema.String, mix: Mix },
  Bad: { reason: Schema.String },
})
export type MixLinkState = typeof MixLinkState.Type

export const Page = defineTaggedUnion({
  Starting: {},
  Shelf: {},
  Following: { input: Schema.String, maybeError: Schema.Option(Schema.String) },
  Library: {},
  Inbox: {},
  Explore: {},
  Mixes: {},
  Site: { origin: Schema.String, maybeSongId: Schema.Option(Schema.String) },
  BadSite: { input: Schema.String },
  Tape: { tape: Tape },
  BadTape: {},
  MixLink: { state: MixLinkState, share: LinkShare },
  MixEditor: {
    maybeMixId: Schema.Option(Schema.String),
    draft: Mix,
    isDirty: Schema.Boolean,
    share: LinkShare,
  },
  Locker: { flow: LockerFlow, codeInput: Schema.String },
  NotFound: {},
})
export type Page = typeof Page.Type

// MODEL

export const Model = Schema.Struct({
  route: AppRoute,
  page: Page,
  // The merged shelf op log (see shared/shelf.ts). The device store holds
  // the durable copy; this is what the views read.
  ops: Schema.Array(Op),
  isStorageDurable: Schema.Boolean,
  locker: LockerStatus,
  sites: Schema.Record(Schema.String, SiteData.schema),
  cards: Schema.Record(Schema.String, CardData.schema),
  downloads: Schema.Record(Schema.String, Download),
  // Songs being deleted from the device, by the tape removed. A save that
  // needs one of them waits until it's gone.
  removals: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  player: Player.Model,
  maybeNotice: Schema.Option(Schema.String),
  // The fragment of the URL the app opened on (a mix or a pairing link),
  // held until device storage answers and the first page is entered.
  bootFragment: Schema.Redacted(Schema.String),
})
export type Model = typeof Model.Type
