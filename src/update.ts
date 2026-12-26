import {
  Array,
  Clock,
  Effect,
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

import { tapesUrl } from './appOrigin'
import { exploreOrigins, mixOrigins, shelfOrigins } from './derive'
import {
  type DeviceStoreService,
  type StoreError,
  withStore,
} from './deviceStore'
import { Edit, applyEdits } from './edits'
import * as LockerClient from './lockerClient'
import { type DeviceSummary, Message, type SyncSummary } from './message'
import {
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
import { loadSite } from './site'

type Services = Player.AudioElementService | DeviceStoreService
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
      ensureSites(
        withPage(routed, Page.Explore()),
        exploreOrigins(shelf, routed.sites),
      ),
    Mixes: () =>
      ensureSites(withPage(routed, Page.Mixes()), shelfOrigins(shelf)),
    Collect: ({ site, song }) => enterSite(site, song),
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

const linkShareAfter = (outcome: ShareOutcome): LinkShare =>
  outcome === 'Shared'
    ? LinkShare.Shared()
    : outcome === 'Copied'
      ? LinkShare.Copied()
      : LinkShare.Idle()

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedLink: ({ request }) =>
      UrlRequest.match<UpdateReturn>(request, {
        Internal: ({ url }) => ({
          model,
          commands: [NavigateInternal({ url: urlToString(url) })],
        }),
        External: ({ href }) => ({ model, commands: [LoadExternal({ href })] }),
      }),

    ChangedUrl: ({ url }) =>
      enterRoute(model, urlToAppRoute(url), fragmentOf(url)),

    CompletedNavigate: () => ({ model }),

    ClickedDismissNotice: () => ({
      model: modifyFields(model, { maybeNotice: () => Option.none() }),
    }),

    AcquiredDeviceStore: () => ({ model, commands: [LoadDevice()] }),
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
      return loaded.page._tag === 'Explore'
        ? ensureSites(
            loaded,
            exploreOrigins(shelfOfModel(loaded), loaded.sites),
          )
        : { model: loaded }
    },

    FailedLoadSite: ({ origin, reason }) => ({
      model: modifyFields(model, {
        sites: sites =>
          Record.set(sites, origin, SiteData.Failure({ error: reason })),
      }),
    }),

    ClickedRetrySite: ({ origin }) => refreshSites(model, [origin]),

    ClickedRefreshSites: () =>
      refreshSites(model, shelfOrigins(shelfOfModel(model))),

    ClickedFollow: ({ origin, name }) =>
      record(model, [Edit.Follow({ origin, name })]),
    ClickedUnfollow: ({ origin }) => record(model, [Edit.Unfollow({ origin })]),
    ClickedSaveSong: ({ origin, songId, title, artist }) =>
      record(model, [Edit.Save({ origin, songId, title, artist })]),
    ClickedUnsaveSong: ({ origin, songId }) =>
      record(model, [Edit.Unsave({ origin, songId })]),
    ClickedCollectTape: ({ ref, title, artist, trackCount }) =>
      record(model, [Edit.Collect({ ref, title, artist, trackCount })]),
    ClickedUncollectTape: ({ ref }) => record(model, [Edit.Uncollect({ ref })]),
    ClickedMarkInboxRead: () =>
      record(model, [Edit.MarkPrefNow({ name: 'inbox.readAt' })]),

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
