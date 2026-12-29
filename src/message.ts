import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { UrlRequest } from 'foldkit/navigation'
import { Url } from 'foldkit/url'

import { ShareOutcome } from './model'
import * as Player from './player'
import { Op } from './shared/shelf'
import { TapeRef } from './shared/tapeRef'
import { Site, SiteCard } from './site'

export const SavedTape = Schema.Struct({
  ref: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  tracks: Schema.Array(Player.Track),
  bytes: Schema.Number,
  savedAt: Schema.Number,
  isComplete: Schema.Boolean,
})
export type SavedTape = typeof SavedTape.Type

export const LockerSummary = Schema.Struct({
  lockerId: Schema.String,
  pendingCount: Schema.Number,
})
export type LockerSummary = typeof LockerSummary.Type

export const DeviceSummary = Schema.Struct({
  ops: Schema.Array(Op),
  isDurable: Schema.Boolean,
  maybeLocker: Schema.Option(LockerSummary),
})
export type DeviceSummary = typeof DeviceSummary.Type

export const SyncSummary = Schema.Struct({
  ops: Schema.Array(Op),
  pendingCount: Schema.Number,
  usedBytes: Schema.Number,
  syncedAt: Schema.Number,
})
export type SyncSummary = typeof SyncSummary.Type

export const Message = defineMessageUnion({
  ClickedLink: { request: UrlRequest },
  ChangedUrl: { url: Url },
  OpenedAppLink: { href: Schema.String },
  CompletedReadLaunchLink: { maybeHref: Schema.Option(Schema.String) },
  CompletedNavigate: {},
  ClickedDismissNotice: {},

  AcquiredDeviceStore: {},
  ReleasedDeviceStore: {},
  FailedAcquireDeviceStore: { reason: Schema.String },
  SucceededLoadDevice: { device: DeviceSummary },
  FailedLoadDevice: { reason: Schema.String },
  AcquiredAudio: {},
  ReleasedAudio: {},
  FailedAcquireAudio: { reason: Schema.String },
  GotPlayerMessage: { message: Player.Message },

  SucceededLoadSite: { origin: Schema.String, site: Site },
  FailedLoadSite: { origin: Schema.String, reason: Schema.String },
  ClickedRetrySite: { origin: Schema.String },
  SucceededLoadCard: { origin: Schema.String, card: SiteCard },
  FailedLoadCard: { origin: Schema.String, reason: Schema.String },

  SucceededLoadDownloads: { tapes: Schema.Array(SavedTape) },
  FailedLoadDownloads: { reason: Schema.String },
  ClickedSaveOffline: {
    ref: Schema.String,
    title: Schema.String,
    artist: Schema.String,
    tracks: Schema.Array(Player.Track),
  },
  SucceededSaveTrack: {
    ref: Schema.String,
    src: Schema.String,
    bytes: Schema.Number,
  },
  FailedSaveTrack: {
    ref: Schema.String,
    src: Schema.String,
    reason: Schema.String,
  },
  SucceededRecordDownload: { ref: Schema.String, savedAt: Schema.Number },
  FailedRecordDownload: { ref: Schema.String, reason: Schema.String },
  ClickedRetrySave: { ref: Schema.String },
  ClickedRemoveOffline: { ref: Schema.String },
  CompletedRemoveOffline: { ref: Schema.String },
  CompletedRemoveAudio: {},
  CompletedNoteSaving: {},
  CompletedRequestPersistence: { isPersisted: Schema.Boolean },

  ClickedFollow: { origin: Schema.String, name: Schema.String },
  ClickedUnfollow: { origin: Schema.String },
  ClickedSaveSong: {
    origin: Schema.String,
    songId: Schema.String,
    title: Schema.String,
    artist: Schema.String,
  },
  ClickedUnsaveSong: { origin: Schema.String, songId: Schema.String },
  ClickedCollectTape: {
    ref: TapeRef,
    title: Schema.String,
    artist: Schema.String,
    trackCount: Schema.Number,
    seenTakes: Schema.Array(Schema.String),
  },
  ClickedUncollectTape: { ref: TapeRef },
  SucceededRecordEdits: { ops: Schema.Array(Op), pendingCount: Schema.Number },
  FailedRecordEdits: { reason: Schema.String },

  UpdatedSiteInput: { value: Schema.String },
  SubmittedSiteInput: {},
  ClickedPlay: { queue: Schema.Array(Player.Track), startIndex: Schema.Number },
  ClickedRefreshSites: {},
  ClickedMarkInboxRead: {},

  ClickedNewMix: {
    songs: Schema.Array(
      Schema.Struct({ site: Schema.String, song: Schema.String }),
    ),
  },
  ClickedPassTheAux: { code: Schema.String },
  UpdatedMixTitle: { value: Schema.String },
  UpdatedMixCurator: { value: Schema.String },
  ClickedAddToMix: { site: Schema.String, song: Schema.String },
  ClickedRemoveFromMix: { index: Schema.Number },
  ClickedMoveInMix: { index: Schema.Number, offset: Schema.Number },
  ClickedSaveMix: {},
  SucceededSaveMix: {
    mixId: Schema.String,
    ops: Schema.Array(Op),
    pendingCount: Schema.Number,
  },
  FailedSaveMix: { reason: Schema.String },
  ClickedDeleteMix: { mixId: Schema.String },
  ClickedShareMix: { code: Schema.String, title: Schema.String },
  CompletedShareMix: { outcome: ShareOutcome },
  FailedShareMix: { reason: Schema.String },

  ClickedCreateLocker: {},
  ClickedSyncNow: {},
  ClickedAddPasskey: {},
  ClickedUnlockWithPasskey: {},
  ClickedShowPairing: {},
  ClickedHideSecret: {},
  ClickedPrintCard: {},
  CompletedPrintCard: {},
  UpdatedRecoveryInput: { value: Schema.String },
  SubmittedRecoveryCode: {},
  ClickedJoinPairing: {},
  ClickedCancelPairing: {},
  ClickedLeaveLocker: {},
  ClickedDeleteLocker: {},
  SucceededLockerAction: { device: DeviceSummary, note: Schema.String },
  FailedLockerAction: { reason: Schema.String },
  SucceededRevealSecret: {
    pairingUrl: Schema.Redacted(Schema.String),
    recoveryCode: Schema.Redacted(Schema.String),
  },
  SucceededSync: { summary: SyncSummary },
  FailedSync: { reason: Schema.String },
  TickedSync: {},
})
export type Message = typeof Message.Type
