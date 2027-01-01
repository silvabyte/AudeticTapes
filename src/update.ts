import {
  Array,
  Clock,
  Effect,
  HashSet,
  Option,
  Record,
  Redacted,
  Result,
  Schema,
} from 'effect'
import { Command, Runtime, Update } from 'foldkit'
import { UrlRequest, load, pushUrl, replaceUrl } from 'foldkit/navigation'
import { modifyFields } from 'foldkit/struct'
import { Url, toString as urlToString } from 'foldkit/url'

import { appPathOf } from './appLinks'
import { tapesUrl } from './appOrigin'
import {
  exploreCardOrigins,
  exploreOrigins,
  mixOrigins,
  shelfOrigins,
  takesToMarkSeen,
} from './derive'
import {
  type DeviceStoreService,
  type StoreError,
  withStore,
} from './deviceStore'
import { Edit, applyEdits } from './edits'
import * as LockerClient from './lockerClient'
import {
  type DeviceSummary,
  Message,
  type SavedTape,
  type SyncSummary,
} from './message'
import {
  CardData,
  Download,
  LinkShare,
  LockerFlow,
  LockerStatus,
  MixLinkState,
  type Model,
  Page,
  type ShareOutcome,
  SiteData,
  SyncState,
} from './model'
import * as OfflineStore from './offline/store'
import * as Player from './player'
import {
  AppRoute,
  fragmentOf,
  lockerRouter,
  mixEditorRouter,
  mixLinkHref,
  mixesRouter,
  siteHref,
  urlToAppRoute,
} from './route'
import {
  decodeSecret,
  encodeSecret,
  fromRecoveryCode,
  secretFromPairing,
} from './shared/lockerCrypto'
import { type Mix, fork, fromCode, toCode } from './shared/mix'
import { normalizeOrigin } from './shared/origin'
import { type Shelf, shelfOf } from './shared/shelf'
import { Tape, parseRef } from './shared/tapeRef'
import { loadCard, loadSite } from './site'
import { Track } from './track'

type Services = Player.AudioOutputService | DeviceStoreService
export type UpdateReturn = Update.Return<Model, Message, Services>

const CURATOR_PREF = 'curator'

// COMMAND

export const NavigateInternal = Command.define('NavigateInternal', {
  args: { url: Schema.String },
  messages: [Message.CompletedNavigate],
  execute: ({ url }) =>
    pushUrl(url).pipe(Effect.as(Message.CompletedNavigate())),
})

export const Redirect = Command.define('Redirect', {
  args: { url: Schema.String },
  messages: [Message.CompletedNavigate],
  execute: ({ url }) =>
    replaceUrl(url).pipe(Effect.as(Message.CompletedNavigate())),
})

const LoadExternal = Command.define('LoadExternal', {
  args: { href: Schema.String },
  messages: [Message.CompletedNavigate],
  execute: ({ href }) =>
    load(href).pipe(Effect.as(Message.CompletedNavigate())),
})

const describeError = (error: string | StoreError): string =>
  typeof error === 'string' ? error : error.reason

export const LoadDevice = Command.define('LoadDevice', {
  messages: [Message.SucceededLoadDevice, Message.FailedLoadDevice],
  execute: LockerClient.loadDevice.pipe(
    Effect.map(device => Message.SucceededLoadDevice({ device })),
    Effect.catch(error =>
      Effect.succeed(
        Message.FailedLoadDevice({ reason: describeError(error) }),
      ),
    ),
  ),
})

export const LoadSite = Command.define('LoadSite', {
  args: { origin: Schema.String },
  messages: [Message.SucceededLoadSite, Message.FailedLoadSite],
  execute: ({ origin }) =>
    loadSite(origin).pipe(
      Effect.map(site => Message.SucceededLoadSite({ origin, site })),
      Effect.catch(reason =>
        Effect.succeed(Message.FailedLoadSite({ origin, reason })),
      ),
    ),
})

export const LoadCard = Command.define('LoadCard', {
  args: { origin: Schema.String },
  messages: [Message.SucceededLoadCard, Message.FailedLoadCard],
  execute: ({ origin }) =>
    loadCard(origin).pipe(
      Effect.map(card => Message.SucceededLoadCard({ origin, card })),
      Effect.catch(reason =>
        Effect.succeed(Message.FailedLoadCard({ origin, reason })),
      ),
    ),
})

// OFFLINE COMMANDS

const describeFailure = (error: unknown): string =>
  error instanceof Error && error.message !== ''
    ? error.message
    : 'Something went wrong on this device.'

export const LoadDownloads = Command.define('LoadDownloads', {
  messages: [Message.SucceededLoadDownloads, Message.FailedLoadDownloads],
  execute: Effect.tryPromise({
    try: OfflineStore.listTapes,
    catch: describeFailure,
  }).pipe(
    Effect.map(tapes => Message.SucceededLoadDownloads({ tapes })),
    Effect.catch(reason =>
      Effect.succeed(Message.FailedLoadDownloads({ reason })),
    ),
  ),
})

export const SaveTrack = Command.define('SaveTrack', {
  args: { ref: Schema.String, src: Schema.String },
  messages: [Message.SucceededSaveTrack, Message.FailedSaveTrack],
  execute: ({ ref, src }) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      return yield* Effect.tryPromise({
        try: () => OfflineStore.saveAudio(src, now),
        catch: describeFailure,
      })
    }).pipe(
      Effect.map(bytes => Message.SucceededSaveTrack({ ref, src, bytes })),
      Effect.catch(reason =>
        Effect.succeed(Message.FailedSaveTrack({ ref, src, reason })),
      ),
    ),
})

export const RecordDownload = Command.define('RecordDownload', {
  args: {
    ref: Schema.String,
    title: Schema.String,
    artist: Schema.String,
    tracks: Schema.Array(Track),
    bytes: Schema.Number,
  },
  messages: [Message.SucceededRecordDownload, Message.FailedRecordDownload],
  execute: ({ ref, title, artist, tracks, bytes }) =>
    Effect.gen(function* () {
      const savedAt = yield* Clock.currentTimeMillis
      yield* Effect.tryPromise({
        try: () =>
          OfflineStore.putTape({
            ref,
            title,
            artist,
            tracks,
            bytes,
            savedAt,
            isComplete: true,
          }),
        catch: describeFailure,
      })
      return savedAt
    }).pipe(
      Effect.map(savedAt => Message.SucceededRecordDownload({ ref, savedAt })),
      Effect.catch(reason =>
        Effect.succeed(Message.FailedRecordDownload({ ref, reason })),
      ),
    ),
})

// Records a tape before its songs are saved, so a save the app is closed in
// the middle of is still listed (as unfinished) next time.
export const NoteSaving = Command.define('NoteSaving', {
  args: {
    ref: Schema.String,
    title: Schema.String,
    artist: Schema.String,
    tracks: Schema.Array(Track),
  },
  messages: [Message.CompletedNoteSaving],
  execute: ({ ref, title, artist, tracks }) =>
    Effect.gen(function* () {
      const savedAt = yield* Clock.currentTimeMillis
      yield* Effect.tryPromise(() =>
        OfflineStore.putTape({
          ref,
          title,
          artist,
          tracks,
          bytes: 0,
          savedAt,
          isComplete: false,
        }),
      ).pipe(Effect.ignore)
      return Message.CompletedNoteSaving()
    }),
})

const removeAudio = (srcs: ReadonlyArray<string>) =>
  Effect.forEach(
    srcs,
    src =>
      Effect.tryPromise(() => OfflineStore.removeAudio(src)).pipe(
        Effect.ignore,
      ),
    { discard: true },
  )

export const RemoveDownload = Command.define('RemoveDownload', {
  args: { ref: Schema.String, srcs: Schema.Array(Schema.String) },
  messages: [Message.CompletedRemoveOffline],
  execute: ({ ref, srcs }) =>
    Effect.tryPromise(() => OfflineStore.deleteTape(ref)).pipe(
      Effect.ignore,
      Effect.andThen(removeAudio(srcs)),
      Effect.as(Message.CompletedRemoveOffline({ ref })),
    ),
})

export const RemoveAudio = Command.define('RemoveAudio', {
  args: { srcs: Schema.Array(Schema.String) },
  messages: [Message.CompletedRemoveAudio],
  execute: ({ srcs }) =>
    removeAudio(srcs).pipe(Effect.as(Message.CompletedRemoveAudio())),
})

export const RequestPersistence = Command.define('RequestPersistence', {
  messages: [Message.CompletedRequestPersistence],
  execute: Effect.promise(OfflineStore.requestPersistence).pipe(
    Effect.map(isPersisted =>
      Message.CompletedRequestPersistence({ isPersisted }),
    ),
  ),
})

export const RecordEdits = Command.define('RecordEdits', {
  args: { edits: Schema.Array(Edit) },
  messages: [Message.SucceededRecordEdits, Message.FailedRecordEdits],
  execute: ({ edits }) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const state = yield* withStore(store =>
        store.update(current => applyEdits(current, edits, now).state),
      )
      return Message.SucceededRecordEdits({
        ops: state.ops,
        pendingCount: state.pending.length,
      })
    }).pipe(
      Effect.catch(error =>
        Effect.succeed(
          Message.FailedRecordEdits({ reason: describeError(error) }),
        ),
      ),
    ),
})

export const SaveMix = Command.define('SaveMix', {
  args: {
    maybeMixId: Schema.Option(Schema.String),
    code: Schema.String,
    curator: Schema.String,
  },
  messages: [Message.SucceededSaveMix, Message.FailedSaveMix],
  execute: ({ maybeMixId, code, curator }) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const mixId = Option.getOrElse(maybeMixId, () => crypto.randomUUID())
      const edits = [
        Edit.PutMix({ mixId, code }),
        Edit.SetPref({ name: CURATOR_PREF, value: curator }),
      ]
      const state = yield* withStore(store =>
        store.update(current => applyEdits(current, edits, now).state),
      )
      return Message.SucceededSaveMix({
        mixId,
        ops: state.ops,
        pendingCount: state.pending.length,
      })
    }).pipe(
      Effect.catch(error =>
        Effect.succeed(Message.FailedSaveMix({ reason: describeError(error) })),
      ),
    ),
})

export const ShareMix = Command.define('ShareMix', {
  args: { url: Schema.String, title: Schema.String },
  messages: [Message.CompletedShareMix, Message.FailedShareMix],
  execute: ({ url, title }) =>
    Effect.tryPromise({
      try: async (): Promise<ShareOutcome> => {
        const data = {
          title,
          text: `${title} · a mixtape on Audetic Tapes`,
          url,
        }
        if (
          typeof navigator.share === 'function' &&
          navigator.canShare?.(data) !== false
        ) {
          return navigator.share(data).then(
            () => 'Shared',
            (error: unknown) => {
              if (
                error instanceof DOMException &&
                error.name === 'AbortError'
              ) {
                return 'Cancelled'
              }
              throw error
            },
          )
        }
        await navigator.clipboard.writeText(url)
        return 'Copied'
      },
      catch: () => 'Couldn’t share. Copy the link from the box below.',
    }).pipe(
      Effect.map(outcome => Message.CompletedShareMix({ outcome })),
      Effect.catch(reason =>
        Effect.succeed(Message.FailedShareMix({ reason })),
      ),
    ),
})

const lockerAction = (
  effect: Effect.Effect<DeviceSummary, string, DeviceStoreService>,
  note: string,
) =>
  effect.pipe(
    Effect.map(device => Message.SucceededLockerAction({ device, note })),
    Effect.catch(reason =>
      Effect.succeed(Message.FailedLockerAction({ reason })),
    ),
  )

export const CreateLocker = Command.define('CreateLocker', {
  messages: [Message.SucceededLockerAction, Message.FailedLockerAction],
  execute: lockerAction(
    LockerClient.createLocker,
    'Your Locker is ready. Add a passkey or save your Locker card next.',
  ),
})

export const JoinWithSecret = Command.define('JoinWithSecret', {
  args: { secret: Schema.Redacted(Schema.String) },
  messages: [Message.SucceededLockerAction, Message.FailedLockerAction],
  execute: ({ secret }) =>
    Option.match(decodeSecret(Redacted.value(secret)), {
      onNone: () =>
        Effect.succeed(
          Message.FailedLockerAction({ reason: 'That code is damaged.' }),
        ),
      onSome: bytes =>
        lockerAction(
          LockerClient.joinWithCode(bytes),
          'This device is in your Locker now.',
        ),
    }),
})

export const AddPasskey = Command.define('AddPasskey', {
  messages: [Message.SucceededLockerAction, Message.FailedLockerAction],
  execute: lockerAction(
    LockerClient.addPasskey,
    'Passkey added. Sign in with it on any device to open your Locker.',
  ),
})

export const UnlockWithPasskey = Command.define('UnlockWithPasskey', {
  messages: [Message.SucceededLockerAction, Message.FailedLockerAction],
  execute: lockerAction(
    LockerClient.unlockWithPasskey,
    'Locker opened. Your shelf is on this device now.',
  ),
})

export const LeaveLocker = Command.define('LeaveLocker', {
  messages: [Message.SucceededLockerAction, Message.FailedLockerAction],
  execute: lockerAction(
    LockerClient.leave,
    'This device left the Locker. Your shelf stays here.',
  ),
})

export const DeleteLocker = Command.define('DeleteLocker', {
  messages: [Message.SucceededLockerAction, Message.FailedLockerAction],
  execute: lockerAction(
    LockerClient.deleteLocker,
    'Locker deleted from the relay. Your shelf stays on this device.',
  ),
})

export const RevealSecret = Command.define('RevealSecret', {
  messages: [Message.SucceededRevealSecret, Message.FailedLockerAction],
  execute: LockerClient.revealSecret.pipe(
    Effect.map(revealed => Message.SucceededRevealSecret(revealed)),
    Effect.catch(reason =>
      Effect.succeed(Message.FailedLockerAction({ reason })),
    ),
  ),
})

export const SyncLocker = Command.define('SyncLocker', {
  messages: [Message.SucceededSync, Message.FailedSync],
  execute: Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    return yield* LockerClient.syncNow(now)
  }).pipe(
    Effect.map((summary: SyncSummary) => Message.SucceededSync({ summary })),
    Effect.catch(reason => Effect.succeed(Message.FailedSync({ reason }))),
  ),
})

export const PrintCard = Command.define('PrintCard', {
  messages: [Message.CompletedPrintCard],
  execute: LockerClient.printCard.pipe(
    Effect.as(Message.CompletedPrintCard()),
    Effect.orElseSucceed(() => Message.CompletedPrintCard()),
  ),
})

// HELPERS

export const shelfOfModel = (model: Model): Shelf => shelfOf(model.ops)

const withPage = (model: Model, page: Page): Model =>
  modifyFields(model, { page: () => page })

const withNotice = (model: Model, notice: string): Model =>
  modifyFields(model, { maybeNotice: () => Option.some(notice) })

// Reads every site in `origins` the app hasn't read (or tried) yet.
export const ensureSites = (
  model: Model,
  origins: ReadonlyArray<string>,
): UpdateReturn => {
  const missing = Array.filter(
    Array.dedupe(origins),
    origin => origin !== '' && !Record.has(model.sites, origin),
  )
  return {
    model: modifyFields(model, {
      sites: sites =>
        Array.reduce(missing, sites, (acc, origin) =>
          Record.set(acc, origin, SiteData.Loading()),
        ),
    }),
    commands: Array.map(missing, origin => LoadSite({ origin })),
  }
}

const refreshSites = (
  model: Model,
  origins: ReadonlyArray<string>,
): UpdateReturn =>
  ensureSites(
    modifyFields(model, {
      sites: sites =>
        Array.reduce(origins, sites, (acc, origin) =>
          Record.remove(acc, origin),
        ),
    }),
    origins,
  )

// Reads the card (manifest) of every site in `origins` not read or tried yet.
export const ensureCards = (
  model: Model,
  origins: ReadonlyArray<string>,
): UpdateReturn => {
  const missing = Array.filter(
    Array.dedupe(origins),
    origin => origin !== '' && !Record.has(model.cards, origin),
  )
  return {
    model: modifyFields(model, {
      cards: cards =>
        Array.reduce(missing, cards, (acc, origin) =>
          Record.set(acc, origin, CardData.Loading()),
        ),
    }),
    commands: Array.map(missing, origin => LoadCard({ origin })),
  }
}

// The webring walk: while Explore is open, read whatever the walk reaches
// now. It follows from the model alone (who the fan follows and what has
// been read so far), so it runs after every change to those, whatever made
// it: a site or card answering or failing, a follow, a refresh.
const continueWalk = (before: Model, after: UpdateReturn): UpdateReturn => {
  const { model } = after
  if (
    model.page._tag !== 'Explore' ||
    (before.page._tag === 'Explore' &&
      before.ops === model.ops &&
      before.sites === model.sites &&
      before.cards === model.cards)
  ) {
    return after
  }
  const walked = ensureCards(
    model,
    exploreCardOrigins(shelfOfModel(model), model.sites, model.cards),
  )
  return {
    ...after,
    ...walked,
    commands: [...(after.commands ?? []), ...(walked.commands ?? [])],
  }
}

const record = (model: Model, edits: ReadonlyArray<Edit>): UpdateReturn => ({
  model,
  commands: [RecordEdits({ edits })],
})

const isBooted = (model: Model): boolean => model.locker._tag !== 'Unknown'

const decodeMix = (code: string): Option.Option<Mix> =>
  Result.match(fromCode(code), {
    onFailure: () => Option.none(),
    onSuccess: Option.some,
  })

const curatorOf = (model: Model): string =>
  shelfOfModel(model).prefs.get(CURATOR_PREF) ?? ''

const emptyMix = (model: Model): Mix => ({
  title: '',
  curator: curatorOf(model),
  passedBy: [],
  entries: [],
})

const ownMixDraft = (model: Model, mixId: string): Option.Option<Mix> =>
  Option.flatMap(
    Array.findFirst(shelfOfModel(model).mixes, mix => mix.mixId === mixId),
    mix => decodeMix(mix.code),
  )

// ROUTES

const enterRoute = (
  model: Model,
  route: AppRoute,
  fragment: string,
): UpdateReturn => {
  const routed = modifyFields(model, { route: () => route })
  if (!isBooted(routed)) {
    return { model: withPage(routed, Page.Starting()) }
  }
  const shelf = shelfOfModel(routed)
  const enterSite = (site: string, song: Option.Option<string>) =>
    Option.match(normalizeOrigin(site), {
      onNone: () => ({
        model: withPage(routed, Page.BadSite({ input: site })),
      }),
      onSome: origin =>
        ensureSites(
          withPage(routed, Page.Site({ origin, maybeSongId: song })),
          [origin],
        ),
    })

  return AppRoute.match<UpdateReturn>(route, {
    Shelf: () =>
      ensureSites(withPage(routed, Page.Shelf()), shelfOrigins(shelf)),
    Following: () =>
      ensureSites(
        withPage(
          routed,
          Page.Following({ input: '', maybeError: Option.none() }),
        ),
        shelfOrigins(shelf),
      ),
    Library: () =>
      ensureSites(withPage(routed, Page.Library()), shelfOrigins(shelf)),
    Inbox: () =>
      ensureSites(withPage(routed, Page.Inbox()), shelfOrigins(shelf)),
    Explore: () =>
      ensureSites(withPage(routed, Page.Explore()), exploreOrigins(shelf)),
    Mixes: () =>
      ensureSites(withPage(routed, Page.Mixes()), shelfOrigins(shelf)),
    // NOTE: Unknown `tape` values (from a newer Takes) open the site, as a
    // link without one would.
    Collect: ({ site, song, tape }) =>
      Option.match(
        Option.flatMap(
          Option.filter(tape, kind => kind === 'evolution'),
          () => Option.all({ origin: normalizeOrigin(site), songId: song }),
        ),
        {
          onNone: () => enterSite(site, song),
          onSome: ({ origin, songId }) =>
            ensureSites(
              withPage(
                routed,
                Page.Tape({ tape: Tape.Evolution({ origin, songId }) }),
              ),
              [origin],
            ),
        },
      ),
    Site: ({ site, song }) => enterSite(site, song),
    Tape: ({ ref }) =>
      Option.match(parseRef(ref), {
        onNone: () => ({ model: withPage(routed, Page.BadTape()) }),
        onSome: tape =>
          ensureSites(
            withPage(routed, Page.Tape({ tape })),
            Tape.match(tape, {
              Mix: ({ code }) =>
                Option.match(decodeMix(code), {
                  onNone: () => [],
                  onSome: mixOrigins,
                }),
              Album: ({ origin }) => [origin],
              Song: ({ origin }) => [origin],
              Evolution: ({ origin }) => [origin],
            }),
          ),
      }),
    MixLink: () =>
      Result.match(fromCode(fragment), {
        onFailure: reason => ({
          model: withPage(
            routed,
            Page.MixLink({
              state: MixLinkState.Bad({ reason }),
              share: LinkShare.Idle(),
            }),
          ),
        }),
        onSuccess: mix =>
          ensureSites(
            withPage(
              routed,
              Page.MixLink({
                state: MixLinkState.Ok({ code: fragment, mix }),
                share: LinkShare.Idle(),
              }),
            ),
            mixOrigins(mix),
          ),
      }),
    MixEditor: ({ maybeMixId }) => {
      const isSameDraft =
        routed.page._tag === 'MixEditor' &&
        Option.getOrNull(routed.page.maybeMixId) ===
          Option.getOrNull(maybeMixId)
      if (isSameDraft) {
        return { model: routed }
      }
      const draft = Option.getOrElse(
        Option.flatMap(maybeMixId, mixId => ownMixDraft(routed, mixId)),
        () => emptyMix(routed),
      )
      return ensureSites(
        withPage(
          routed,
          Page.MixEditor({
            maybeMixId,
            draft,
            isDirty: false,
            share: LinkShare.Idle(),
          }),
        ),
        [...shelfOrigins(shelf), ...mixOrigins(draft)],
      )
    },
    Locker: () =>
      Option.match(secretFromPairing(fragment), {
        onNone: () => ({
          model: withPage(
            routed,
            Page.Locker({ flow: LockerFlow.Idle(), codeInput: '' }),
          ),
        }),
        onSome: secret => ({
          model: withPage(
            routed,
            Page.Locker({
              flow: LockerFlow.ConfirmPairing({
                secret: Redacted.make(encodeSecret(secret)),
              }),
              codeInput: '',
            }),
          ),
          // NOTE: The secret leaves the address bar (and history) at once.
          commands: [Redirect({ url: lockerRouter() })],
        }),
      }),
    NotFound: () => ({ model: withPage(routed, Page.NotFound()) }),
  })
}

// INIT

export const init: Runtime.RoutingApplicationInit<Model, Message> = (
  url: Url,
) => ({
  model: {
    route: urlToAppRoute(url),
    page: Page.Starting(),
    ops: [],
    isStorageDurable: true,
    locker: LockerStatus.Unknown(),
    sites: {},
    cards: {},
    downloads: {},
    removals: {},
    player: Player.initModel(),
    maybeNotice: Option.none(),
    bootFragment: Redacted.make(fragmentOf(url)),
  },
})

// UPDATE

const playerFold = {
  read: (model: Model) => Option.some(model.player),
  write: (model: Model, nextPlayer: Player.Model) =>
    modifyFields(model, { player: () => nextPlayer }),
  toParentMessage: (message: Player.Message) =>
    Message.GotPlayerMessage({ message }),
}

const foldPlayer = Update.foldChild({ update: Player.update, ...playerFold })

const playQueue = Update.foldChild({
  update: (
    player: Player.Model,
    {
      queue,
      startIndex,
    }: { queue: ReadonlyArray<Player.Track>; startIndex: number },
  ) => Player.playQueue(player, queue, startIndex),
  ...playerFold,
})

const informPlayer = Update.foldChild({
  update: (
    player: Player.Model,
    inform: (player: Player.Model) => Player.UpdateReturn,
  ) => inform(player),
  ...playerFold,
})

const lockerStatusOf = (device: DeviceSummary): LockerStatus =>
  Option.match(device.maybeLocker, {
    onNone: () => LockerStatus.Off(),
    onSome: ({ lockerId, pendingCount }) =>
      LockerStatus.Linked({
        lockerId,
        pendingCount,
        usedBytes: 0,
        maybeLastSyncedAt: Option.none(),
        sync: SyncState.Idle(),
      }),
  })

const startSync = (model: Model): UpdateReturn =>
  LockerStatus.match<UpdateReturn>(model.locker, {
    Unknown: () => ({ model }),
    Off: () => ({ model }),
    Linked: linked =>
      linked.sync._tag === 'Syncing'
        ? {
            model: modifyFields(model, {
              locker: () =>
                LockerStatus.Linked({
                  ...linked,
                  sync: SyncState.Syncing({ isQueued: true }),
                }),
            }),
          }
        : {
            model: modifyFields(model, {
              locker: () =>
                LockerStatus.Linked({
                  ...linked,
                  sync: SyncState.Syncing({ isQueued: false }),
                }),
            }),
            commands: [SyncLocker()],
          },
  })

const withPendingCount = (model: Model, pendingCount: number): Model =>
  modifyFields(model, {
    locker: locker =>
      locker._tag === 'Linked'
        ? LockerStatus.Linked({ ...locker, pendingCount })
        : locker,
  })

const withOps = (
  model: Model,
  ops: Model['ops'],
  pendingCount: number,
): Model =>
  withPendingCount(modifyFields(model, { ops: () => ops }), pendingCount)

const withLockerFlow = (model: Model, flow: LockerFlow): Model =>
  model.page._tag === 'Locker'
    ? withPage(model, Page.Locker({ ...model.page, flow }))
    : model

const withMixShare = (model: Model, share: LinkShare): Model =>
  model.page._tag === 'MixLink'
    ? withPage(model, Page.MixLink({ ...model.page, share }))
    : model.page._tag === 'MixEditor'
      ? withPage(model, Page.MixEditor({ ...model.page, share }))
      : model

const editDraft = (model: Model, change: (draft: Mix) => Mix): UpdateReturn =>
  model.page._tag === 'MixEditor'
    ? {
        model: withPage(
          model,
          Page.MixEditor({
            ...model.page,
            draft: change(model.page.draft),
            isDirty: true,
            share: LinkShare.Idle(),
          }),
        ),
      }
    : { model }

const moveEntry = <A>(
  items: ReadonlyArray<A>,
  index: number,
  offset: number,
): ReadonlyArray<A> => {
  const target = index + offset
  return Option.match(
    Option.all([Array.get(items, index), Array.get(items, target)]),
    {
      onNone: () => items,
      onSome: ([moving, other]) =>
        Array.map(items, (item, at) =>
          at === index ? other : at === target ? moving : item,
        ),
    },
  )
}

// A link to Tapes that opened the native app: go where it points.
const openAppLink = (model: Model, href: string): UpdateReturn =>
  Option.match(appPathOf(href), {
    onNone: () => ({ model }),
    onSome: path => ({ model, commands: [NavigateInternal({ url: path })] }),
  })

// OFFLINE

const savedDownload = (tape: SavedTape): Download =>
  Download.Saved({
    title: tape.title,
    artist: tape.artist,
    tracks: tape.tracks,
    bytes: tape.bytes,
    savedAt: tape.savedAt,
  })

// Whether `download` is saving `src` right now.
const isSavingTrack = (download: Download, src: string): boolean =>
  download._tag === 'Saving' &&
  Option.exists(
    Array.get(download.tracks, download.done),
    track => track.src === src,
  )

const withDownload = (model: Model, ref: string, download: Download): Model =>
  modifyFields(model, {
    downloads: downloads => Record.set(downloads, ref, download),
  })

// Whether another saved (or saving) tape holds this song, so removing one
// tape never deletes audio another still needs.
const isAudioInUse = (model: Model, src: string): boolean =>
  HashSet.has(
    HashSet.fromIterable(
      Array.flatMap(Record.values(model.downloads), download =>
        Array.map(download.tracks, track => track.src),
      ),
    ),
    src,
  )

// Whether a removal still running would delete what this save needs.
const isBeingRemoved = (
  model: Model,
  ref: string,
  tracks: ReadonlyArray<Track>,
): boolean =>
  Record.has(model.removals, ref) ||
  Array.some(Record.values(model.removals), srcs =>
    Array.some(tracks, track => Array.contains(srcs, track.src)),
  )

// Starts saving a tape. One saved before (its artist has added songs since)
// is gone through again: songs already here are found, not fetched, and
// songs it no longer has are let go.
const saveTape = (
  model: Model,
  ref: string,
  tape: Readonly<{
    title: string
    artist: string
    tracks: ReadonlyArray<Track>
  }>,
  first: Track,
): UpdateReturn => {
  const saving = withDownload(
    model,
    ref,
    Download.Saving({ ...tape, done: 0, bytes: 0 }),
  )
  const dropped = Array.filter(
    Array.dedupe(
      Array.map(
        Option.match(Record.get(model.downloads, ref), {
          onNone: () => [],
          onSome: before => before.tracks,
        }),
        track => track.src,
      ),
    ),
    src => !isAudioInUse(saving, src),
  )
  return {
    model: saving,
    commands: [
      NoteSaving({ ref, ...tape }),
      SaveTrack({ ref, src: first.src }),
      RequestPersistence(),
      ...(Array.isReadonlyArrayEmpty(dropped)
        ? []
        : [RemoveAudio({ srcs: dropped })]),
    ],
  }
}

// Saves the next track of a tape, one at a time, or records the tape once
// every track is on the device.
const continueSaving = (
  model: Model,
  ref: string,
  download: Extract<Download, { readonly _tag: 'Saving' }>,
): UpdateReturn =>
  Option.match(Array.get(download.tracks, download.done), {
    onNone: () => ({
      model: withDownload(model, ref, Download.Saving(download)),
      commands: [
        RecordDownload({
          ref,
          title: download.title,
          artist: download.artist,
          tracks: download.tracks,
          bytes: download.bytes,
        }),
      ],
    }),
    onSome: next => ({
      model: withDownload(model, ref, Download.Saving(download)),
      commands: [SaveTrack({ ref, src: next.src })],
    }),
  })

const linkShareAfter = (outcome: ShareOutcome): LinkShare =>
  outcome === 'Shared'
    ? LinkShare.Shared()
    : outcome === 'Copied'
      ? LinkShare.Copied()
      : LinkShare.Idle()

export const update = (model: Model, message: Message): UpdateReturn =>
  continueWalk(model, step(model, message))

const step = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedLink: ({ request }) =>
      UrlRequest.match<UpdateReturn>(request, {
        Internal: ({ url }) => ({
          model,
          commands: [NavigateInternal({ url: urlToString(url) })],
        }),
        External: ({ href }) => ({ model, commands: [LoadExternal({ href })] }),
      }),

    // NOTE: Before device storage answers, the route waits on the Starting
    // page; its fragment (a mix, a pairing secret) waits with it.
    ChangedUrl: ({ url }) =>
      enterRoute(
        isBooted(model)
          ? model
          : modifyFields(model, {
              bootFragment: () => Redacted.make(fragmentOf(url)),
            }),
        urlToAppRoute(url),
        fragmentOf(url),
      ),

    OpenedAppLink: ({ href }) => openAppLink(model, href),

    CompletedNavigate: () => ({ model }),

    ClickedDismissNotice: () => ({
      model: modifyFields(model, { maybeNotice: () => Option.none() }),
    }),

    AcquiredDeviceStore: () => ({
      model,
      commands: [LoadDevice(), LoadDownloads()],
    }),
    ReleasedDeviceStore: () => ({ model }),
    FailedAcquireDeviceStore: ({ reason }) => ({
      model: withNotice(model, `Storage is unavailable: ${reason}`),
    }),

    SucceededLoadDevice: ({ device }) =>
      Update.combine(
        modifyFields(model, {
          ops: () => device.ops,
          isStorageDurable: () => device.isDurable,
          locker: () => lockerStatusOf(device),
        }),
        [
          stepModel =>
            enterRoute(
              modifyFields(stepModel, {
                bootFragment: () => Redacted.make(''),
              }),
              stepModel.route,
              Redacted.value(stepModel.bootFragment),
            ),
          stepModel =>
            ensureSites(stepModel, shelfOrigins(shelfOfModel(stepModel))),
          startSync,
        ],
      ),

    FailedLoadDevice: ({ reason }) =>
      enterRoute(
        withNotice(
          modifyFields(model, {
            locker: () => LockerStatus.Off(),
            isStorageDurable: () => false,
          }),
          `Your shelf couldn’t be opened on this device: ${reason}`,
        ),
        model.route,
        '',
      ),

    AcquiredAudio: () => informPlayer(model, Player.informAudioAcquired),
    ReleasedAudio: () => informPlayer(model, Player.informAudioReleased),
    FailedAcquireAudio: ({ reason }) =>
      informPlayer(model, player => Player.informAudioFailed(player, reason)),
    GotPlayerMessage: ({ message }) => foldPlayer(model, message),

    SucceededLoadSite: ({ origin, site }) => {
      const loaded = modifyFields(model, {
        sites: sites =>
          Record.set(sites, origin, SiteData.Success({ data: site })),
      })
      return { model: loaded }
    },

    FailedLoadSite: ({ origin, reason }) => ({
      model: modifyFields(model, {
        sites: sites =>
          Record.set(sites, origin, SiteData.Failure({ error: reason })),
      }),
    }),

    ClickedRetrySite: ({ origin }) => refreshSites(model, [origin]),

    ClickedRefreshSites: () =>
      model.page._tag === 'Explore'
        ? refreshSites(
            modifyFields(model, { cards: () => ({}) }),
            shelfOrigins(shelfOfModel(model)),
          )
        : refreshSites(model, shelfOrigins(shelfOfModel(model))),

    SucceededLoadCard: ({ origin, card }) => {
      const loaded = modifyFields(model, {
        cards: cards =>
          Record.set(cards, origin, CardData.Success({ data: card })),
      })
      return { model: loaded }
    },

    FailedLoadCard: ({ origin, reason }) => ({
      model: modifyFields(model, {
        cards: cards =>
          Record.set(cards, origin, CardData.Failure({ error: reason })),
      }),
    }),

    SucceededLoadDownloads: ({ tapes }) => ({
      model: modifyFields(model, {
        downloads: downloads =>
          Array.reduce(tapes, downloads, (acc, tape) =>
            Record.has(acc, tape.ref)
              ? acc
              : Record.set(
                  acc,
                  tape.ref,
                  tape.isComplete
                    ? savedDownload(tape)
                    : Download.Failed({
                        title: tape.title,
                        artist: tape.artist,
                        tracks: tape.tracks,
                        done: 0,
                        bytes: 0,
                        reason: 'Saving stopped before it finished.',
                      }),
                ),
          ),
      }),
    }),

    // NOTE: Without the list, saved tapes look unsaved and play from the
    // artists' sites. Say so: the fan may be about to go offline.
    FailedLoadDownloads: () => ({
      model: withNotice(
        model,
        'Saved tapes couldn’t be read on this device. Close and reopen Tapes to try again.',
      ),
    }),

    ClickedSaveOffline: ({ ref, title, artist, tracks }) =>
      Option.match(Array.head(tracks), {
        onNone: () => ({
          model: withNotice(model, 'Nothing on this tape can be saved yet.'),
        }),
        onSome: first =>
          Option.exists(
            Record.get(model.downloads, ref),
            download => download._tag === 'Saving',
          )
            ? { model }
            : isBeingRemoved(model, ref, tracks)
              ? {
                  model: withNotice(
                    model,
                    'Still removing the last copy. Try again in a moment.',
                  ),
                }
              : saveTape(model, ref, { title, artist, tracks }, first),
      }),

    SucceededSaveTrack: ({ ref, src, bytes }) =>
      Option.match(
        Option.filter(Record.get(model.downloads, ref), download =>
          isSavingTrack(download, src),
        ),
        {
          onNone: () => ({
            model,
            commands: isAudioInUse(model, src)
              ? []
              : [RemoveAudio({ srcs: [src] })],
          }),
          onSome: download =>
            download._tag === 'Saving'
              ? continueSaving(model, ref, {
                  ...download,
                  done: download.done + 1,
                  bytes: download.bytes + bytes,
                })
              : { model },
        },
      ),

    // Only the song being saved now can stop the save: a late answer from a
    // save the fan cancelled and started again is ignored.
    FailedSaveTrack: ({ ref, src, reason }) =>
      Option.match(
        Option.filter(Record.get(model.downloads, ref), download =>
          isSavingTrack(download, src),
        ),
        {
          onNone: () => ({ model }),
          onSome: download =>
            download._tag === 'Saving'
              ? {
                  model: withDownload(
                    model,
                    ref,
                    Download.Failed({
                      title: download.title,
                      artist: download.artist,
                      tracks: download.tracks,
                      done: download.done,
                      bytes: download.bytes,
                      reason,
                    }),
                  ),
                }
              : { model },
        },
      ),

    SucceededRecordDownload: ({ ref, savedAt }) =>
      Option.match(Record.get(model.downloads, ref), {
        onNone: () => ({ model }),
        onSome: download =>
          download._tag === 'Saving'
            ? {
                model: withDownload(
                  model,
                  ref,
                  Download.Saved({
                    title: download.title,
                    artist: download.artist,
                    tracks: download.tracks,
                    bytes: download.bytes,
                    savedAt,
                  }),
                ),
              }
            : { model },
      }),

    FailedRecordDownload: ({ ref, reason }) =>
      Option.match(Record.get(model.downloads, ref), {
        onNone: () => ({ model }),
        onSome: download =>
          download._tag === 'Saving'
            ? {
                model: withDownload(
                  model,
                  ref,
                  Download.Failed({
                    title: download.title,
                    artist: download.artist,
                    tracks: download.tracks,
                    done: download.done,
                    bytes: download.bytes,
                    reason,
                  }),
                ),
              }
            : { model },
      }),

    ClickedRetrySave: ({ ref }) =>
      Option.match(Record.get(model.downloads, ref), {
        onNone: () => ({ model }),
        onSome: download =>
          download._tag === 'Failed' &&
          !isBeingRemoved(model, ref, download.tracks)
            ? continueSaving(
                model,
                ref,
                Download.Saving({
                  title: download.title,
                  artist: download.artist,
                  tracks: download.tracks,
                  done: download.done,
                  bytes: download.bytes,
                }),
              )
            : { model },
      }),

    ClickedRemoveOffline: ({ ref }) =>
      Option.match(Record.get(model.downloads, ref), {
        onNone: () => ({ model }),
        onSome: download => {
          const removed = modifyFields(model, {
            downloads: downloads => Record.remove(downloads, ref),
          })
          const srcs = Array.filter(
            Array.dedupe(Array.map(download.tracks, track => track.src)),
            src => !isAudioInUse(removed, src),
          )
          return {
            model: modifyFields(removed, {
              removals: removals => Record.set(removals, ref, srcs),
            }),
            commands: [RemoveDownload({ ref, srcs })],
          }
        },
      }),

    CompletedRemoveOffline: ({ ref }) => ({
      model: modifyFields(model, {
        removals: removals => Record.remove(removals, ref),
      }),
    }),
    CompletedRemoveAudio: () => ({ model }),
    CompletedNoteSaving: () => ({ model }),
    CompletedRequestPersistence: () => ({ model }),

    ClickedFollow: ({ origin, name }) =>
      record(model, [Edit.Follow({ origin, name })]),
    ClickedUnfollow: ({ origin }) => record(model, [Edit.Unfollow({ origin })]),
    ClickedSaveSong: ({ origin, songId, title, artist }) =>
      record(model, [Edit.Save({ origin, songId, title, artist })]),
    ClickedUnsaveSong: ({ origin, songId }) =>
      record(model, [Edit.Unsave({ origin, songId })]),
    ClickedCollectTape: ({ ref, title, artist, trackCount, seenTakes }) =>
      record(model, [
        Edit.Collect({ ref, title, artist, trackCount, seenTakes }),
      ]),
    ClickedUncollectTape: ({ ref }) => record(model, [Edit.Uncollect({ ref })]),
    ClickedMarkInboxRead: () =>
      record(model, [
        Edit.MarkPrefNow({ name: 'inbox.readAt' }),
        ...Array.map(
          takesToMarkSeen(shelfOfModel(model), model.sites),
          ({ tape, seenTakes }) => Edit.SeeTakes({ ref: tape.ref, seenTakes }),
        ),
      ]),

    SucceededRecordEdits: ({ ops, pendingCount }) =>
      startSync(withOps(model, ops, pendingCount)),

    FailedRecordEdits: ({ reason }) => ({
      model: withNotice(model, `That change couldn’t be saved: ${reason}`),
    }),

    UpdatedSiteInput: ({ value }) =>
      model.page._tag === 'Following'
        ? {
            model: withPage(
              model,
              Page.Following({ input: value, maybeError: Option.none() }),
            ),
          }
        : { model },

    SubmittedSiteInput: () =>
      model.page._tag === 'Following'
        ? Option.match(normalizeOrigin(model.page.input), {
            onNone: () => ({
              model: withPage(
                model,
                Page.Following({
                  input:
                    model.page._tag === 'Following' ? model.page.input : '',
                  maybeError: Option.some(
                    'Paste the address of an Audetic Takes site, like wrens.example.',
                  ),
                }),
              ),
            }),
            onSome: origin => ({
              model,
              commands: [NavigateInternal({ url: siteHref(origin) })],
            }),
          })
        : { model },

    ClickedPlay: ({ queue, startIndex }) =>
      Array.isReadonlyArrayEmpty(queue)
        ? { model: withNotice(model, 'Nothing here is playable yet.') }
        : playQueue(model, { queue, startIndex }),

    ClickedNewMix: ({ songs }) => ({
      model: withPage(
        model,
        Page.MixEditor({
          maybeMixId: Option.none(),
          draft: { ...emptyMix(model), entries: songs },
          isDirty: Array.isReadonlyArrayNonEmpty(songs),
          share: LinkShare.Idle(),
        }),
      ),
      commands: [
        NavigateInternal({
          url: mixEditorRouter({ maybeMixId: Option.none() }),
        }),
      ],
    }),

    ClickedPassTheAux: ({ code }) =>
      Option.match(decodeMix(code), {
        onNone: () => ({ model }),
        onSome: mix => ({
          model: withPage(
            model,
            Page.MixEditor({
              maybeMixId: Option.none(),
              draft: fork(mix, curatorOf(model)),
              isDirty: true,
              share: LinkShare.Idle(),
            }),
          ),
          commands: [
            NavigateInternal({
              url: mixEditorRouter({ maybeMixId: Option.none() }),
            }),
          ],
        }),
      }),

    UpdatedMixTitle: ({ value }) =>
      editDraft(model, draft => ({ ...draft, title: value })),
    UpdatedMixCurator: ({ value }) =>
      editDraft(model, draft => ({ ...draft, curator: value })),
    ClickedAddToMix: ({ site, song }) =>
      editDraft(model, draft => ({
        ...draft,
        entries: [...draft.entries, { site, song }],
      })),
    ClickedRemoveFromMix: ({ index }) =>
      editDraft(model, draft => ({
        ...draft,
        entries: Array.remove(draft.entries, index),
      })),
    ClickedMoveInMix: ({ index, offset }) =>
      editDraft(model, draft => ({
        ...draft,
        entries: moveEntry(draft.entries, index, offset),
      })),

    ClickedSaveMix: () =>
      model.page._tag === 'MixEditor'
        ? {
            model,
            commands: [
              SaveMix({
                maybeMixId: model.page.maybeMixId,
                code: toCode(model.page.draft),
                curator: model.page.draft.curator,
              }),
            ],
          }
        : { model },

    SucceededSaveMix: ({ mixId, ops, pendingCount }) => {
      const saved = withOps(model, ops, pendingCount)
      const withEditor =
        saved.page._tag === 'MixEditor'
          ? withPage(
              saved,
              Page.MixEditor({
                ...saved.page,
                maybeMixId: Option.some(mixId),
                isDirty: false,
              }),
            )
          : saved
      const synced = startSync(withEditor)
      return {
        model: synced.model,
        commands: [
          ...(synced.commands ?? []),
          Redirect({
            url: mixEditorRouter({ maybeMixId: Option.some(mixId) }),
          }),
        ],
      }
    },

    FailedSaveMix: ({ reason }) => ({
      model: withNotice(model, `The mix couldn’t be saved: ${reason}`),
    }),

    ClickedDeleteMix: ({ mixId }) => ({
      model,
      commands: [
        RecordEdits({ edits: [Edit.DeleteMix({ mixId })] }),
        NavigateInternal({ url: mixesRouter() }),
      ],
    }),

    ClickedShareMix: ({ code, title }) => ({
      model: withMixShare(model, LinkShare.Sharing()),
      commands: [ShareMix({ url: `${tapesUrl}${mixLinkHref(code)}`, title })],
    }),

    CompletedShareMix: ({ outcome }) => ({
      model: withMixShare(model, linkShareAfter(outcome)),
    }),

    FailedShareMix: ({ reason }) => ({
      model: withMixShare(model, LinkShare.Failed({ reason })),
    }),

    ClickedCreateLocker: () => ({
      model: withLockerFlow(
        model,
        LockerFlow.Working({ label: 'Making your Locker…' }),
      ),
      commands: [CreateLocker()],
    }),

    ClickedSyncNow: () => startSync(model),

    ClickedAddPasskey: () => ({
      model: withLockerFlow(
        model,
        LockerFlow.Working({ label: 'Waiting for your passkey…' }),
      ),
      commands: [AddPasskey()],
    }),

    ClickedUnlockWithPasskey: () => ({
      model: withLockerFlow(
        model,
        LockerFlow.Working({ label: 'Waiting for your passkey…' }),
      ),
      commands: [UnlockWithPasskey()],
    }),

    ClickedShowPairing: () => ({ model, commands: [RevealSecret()] }),

    ClickedHideSecret: () => ({
      model: withLockerFlow(model, LockerFlow.Idle()),
    }),

    ClickedPrintCard: () => ({ model, commands: [PrintCard()] }),
    CompletedPrintCard: () => ({ model }),

    UpdatedRecoveryInput: ({ value }) =>
      model.page._tag === 'Locker'
        ? {
            model: withPage(
              model,
              Page.Locker({ ...model.page, codeInput: value }),
            ),
          }
        : { model },

    SubmittedRecoveryCode: () =>
      model.page._tag === 'Locker'
        ? Option.match(fromRecoveryCode(model.page.codeInput), {
            onNone: () => ({
              model: withLockerFlow(
                model,
                LockerFlow.Failed({
                  reason:
                    'That code doesn’t check out. Look for a mistyped symbol.',
                }),
              ),
            }),
            onSome: secret => ({
              model: withLockerFlow(
                model,
                LockerFlow.Working({ label: 'Opening your Locker…' }),
              ),
              commands: [
                JoinWithSecret({ secret: Redacted.make(encodeSecret(secret)) }),
              ],
            }),
          })
        : { model },

    ClickedJoinPairing: () =>
      model.page._tag === 'Locker' && model.page.flow._tag === 'ConfirmPairing'
        ? {
            model: withLockerFlow(
              model,
              LockerFlow.Working({ label: 'Joining your Locker…' }),
            ),
            commands: [JoinWithSecret({ secret: model.page.flow.secret })],
          }
        : { model },

    ClickedCancelPairing: () => ({
      model: withLockerFlow(model, LockerFlow.Idle()),
    }),

    ClickedLeaveLocker: () => ({
      model: withLockerFlow(model, LockerFlow.Working({ label: 'Leaving…' })),
      commands: [LeaveLocker()],
    }),

    ClickedDeleteLocker: () => ({
      model: withLockerFlow(model, LockerFlow.Working({ label: 'Deleting…' })),
      commands: [DeleteLocker()],
    }),

    SucceededLockerAction: ({ device, note }) => {
      const updated = withNotice(
        withLockerFlow(
          modifyFields(model, {
            ops: () => device.ops,
            locker: () => lockerStatusOf(device),
          }),
          LockerFlow.Idle(),
        ),
        note,
      )
      const withSites = ensureSites(
        updated,
        shelfOrigins(shelfOfModel(updated)),
      )
      // NOTE: Sync once more so the deck shows a real "Synced at" and the
      // relay's usage, instead of guessing from the action.
      const synced = startSync(withSites.model)
      return {
        model: synced.model,
        commands: [...(withSites.commands ?? []), ...(synced.commands ?? [])],
      }
    },

    FailedLockerAction: ({ reason }) => ({
      model: withLockerFlow(model, LockerFlow.Failed({ reason })),
    }),

    SucceededRevealSecret: ({ pairingUrl, recoveryCode }) => ({
      model: withLockerFlow(
        model,
        LockerFlow.Revealed({ pairingUrl, recoveryCode }),
      ),
    }),

    SucceededSync: ({ summary }) => {
      const wasQueued =
        model.locker._tag === 'Linked' &&
        model.locker.sync._tag === 'Syncing' &&
        model.locker.sync.isQueued
      const synced = modifyFields(model, {
        ops: () => summary.ops,
        locker: locker =>
          locker._tag === 'Linked'
            ? LockerStatus.Linked({
                ...locker,
                pendingCount: summary.pendingCount,
                usedBytes: summary.usedBytes,
                maybeLastSyncedAt: Option.some(summary.syncedAt),
                sync: SyncState.Idle(),
              })
            : locker,
      })
      const withSites = ensureSites(synced, shelfOrigins(shelfOfModel(synced)))
      if (!wasQueued) {
        return withSites
      }
      const again = startSync(withSites.model)
      return {
        model: again.model,
        commands: [...(withSites.commands ?? []), ...(again.commands ?? [])],
      }
    },

    FailedSync: ({ reason }) => ({
      model: modifyFields(model, {
        locker: locker =>
          locker._tag === 'Linked'
            ? LockerStatus.Linked({
                ...locker,
                sync: SyncState.Failed({ reason }),
              })
            : locker,
      }),
    }),

    TickedSync: () => startSync(model),
  })
