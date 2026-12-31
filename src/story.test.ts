import { Option, Record, Redacted } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { fromString } from 'foldkit/url'
import { describe, expect, test } from 'vitest'

import { Edit } from './edits'
import { Message } from './message'
import { LockerFlow, LockerStatus, SyncState } from './model'
import { encodeBytes } from './shared/base64url'
import { pairingFragment } from './shared/lockerCrypto'
import { Tape, toRef } from './shared/tapeRef'
import {
  booted,
  followOps,
  initAt,
  lark,
  moth,
  opsOf,
  site,
  track,
  wrens,
} from './test/fixtures'
import {
  JoinWithSecret,
  LoadCard,
  NavigateInternal,
  RecordEdits,
  Redirect,
  SyncLocker,
  update,
} from './update'

const secret = new Uint8Array(32).fill(7)
const lockerSummary = { lockerId: 'L'.repeat(43), pendingCount: 0 }

describe('boot', () => {
  test('the shelf opens once device storage answers, with sync off', () => {
    story(
      update,
      given(initAt('https://tapes.audetic.link/')),
      model(starting => {
        expect(starting.page._tag).toBe('Starting')
        expect(starting.locker._tag).toBe('Unknown')
      }),
      message(
        Message.SucceededLoadDevice({
          device: { ops: [], isDurable: true, maybeLocker: Option.none() },
        }),
      ),
      model(ready => {
        expect(ready.page._tag).toBe('Shelf')
        expect(ready.locker._tag).toBe('Off')
      }),
      Command.expectNone(),
    )
  })

  test('a device already in a Locker syncs as soon as it boots', () => {
    story(
      update,
      given(initAt('https://tapes.audetic.link/')),
      message(
        Message.SucceededLoadDevice({
          device: {
            ops: [],
            isDurable: true,
            maybeLocker: Option.some(lockerSummary),
          },
        }),
      ),
      model(ready => {
        expect(ready.locker._tag).toBe('Linked')
      }),
      Command.expectExact(SyncLocker),
      Command.resolve(SyncLocker, Message.FailedSync({ reason: 'offline' })),
      model(failed => {
        expect(failed.locker._tag === 'Linked' && failed.locker.sync._tag).toBe(
          'Failed',
        )
      }),
    )
  })
})

describe('links opened before the app is ready', () => {
  test('a mix link that arrives while storage is opening keeps its mix', () => {
    const mixUrl = Option.getOrThrow(
      fromString('https://tapes.audetic.link/m#M1.notamix'),
    )
    story(
      update,
      given(initAt('https://tapes.audetic.link/')),
      message(Message.ChangedUrl({ url: mixUrl })),
      model(waiting => {
        expect(waiting.page._tag).toBe('Starting')
        expect(Redacted.value(waiting.bootFragment)).toBe('M1.notamix')
      }),
      message(
        Message.SucceededLoadDevice({
          device: { ops: [], isDurable: true, maybeLocker: Option.none() },
        }),
      ),
      model(ready => {
        expect(ready.page._tag).toBe('MixLink')
        expect(Redacted.value(ready.bootFragment)).toBe('')
      }),
    )
  })

  test('the native app opens a link to Tapes, and ignores any other', () => {
    story(
      update,
      given(booted('https://tapes.audetic.link/')),
      message(
        Message.OpenedAppLink({ href: 'https://tapes.audetic.link/explore' }),
      ),
      Command.expectExact(NavigateInternal({ url: '/explore' })),
      Command.resolve(NavigateInternal, Message.CompletedNavigate()),
    )
    story(
      update,
      given(booted('https://tapes.audetic.link/')),
      message(
        Message.OpenedAppLink({ href: 'https://elsewhere.example/explore' }),
      ),
      Command.expectNone(),
    )
  })
})

describe('collect links', () => {
  const collect = (query: string) =>
    booted(`https://tapes.audetic.link/c?${query}`)

  test('a link to a song’s Evolution opens its Evolution tape', () => {
    const { page } = collect(
      'site=https%3A%2F%2Fwrens.example&song=s1&tape=evolution',
    )
    expect(page).toMatchObject({
      _tag: 'Tape',
      tape: {
        _tag: 'Evolution',
        origin: 'https://wrens.example',
        songId: 's1',
      },
    })
  })

  test('a tape kind Tapes doesn’t know, or no song, opens the site', () => {
    expect(
      collect('site=https%3A%2F%2Fwrens.example&song=s1&tape=remixes').page,
    ).toMatchObject({ _tag: 'Site', origin: 'https://wrens.example' })
    expect(
      collect('site=https%3A%2F%2Fwrens.example&tape=evolution').page,
    ).toMatchObject({ _tag: 'Site', origin: 'https://wrens.example' })
  })
})

describe('shelf edits', () => {
  test('following an artist records the edit on the device', () => {
    const ops = opsOf([Edit.Follow({ origin: wrens, name: 'Wrens' })])
    story(
      update,
      given(booted('https://tapes.audetic.link/following')),
      message(Message.ClickedFollow({ origin: wrens, name: 'Wrens' })),
      Command.expectExact(RecordEdits),
      Command.resolve(
        RecordEdits,
        Message.SucceededRecordEdits({ ops, pendingCount: 0 }),
      ),
      model(followed => {
        expect(followed.ops).toEqual(ops)
      }),
    )
  })
})

describe('locker', () => {
  test('a pairing link asks first, scrubs the secret from the address bar, then joins', () => {
    story(
      update,
      given(
        initAt(`https://tapes.audetic.link/locker#${pairingFragment(secret)}`),
      ),
      message(
        Message.SucceededLoadDevice({
          device: { ops: [], isDurable: true, maybeLocker: Option.none() },
        }),
      ),
      model(asking => {
        expect(asking.page._tag === 'Locker' && asking.page.flow._tag).toBe(
          'ConfirmPairing',
        )
      }),
      Command.expectExact(Redirect),
      Command.resolve(Redirect, Message.CompletedNavigate()),
      message(Message.ClickedJoinPairing()),
      model(joining => {
        expect(joining.page._tag === 'Locker' && joining.page.flow._tag).toBe(
          'Working',
        )
      }),
      Command.expectExact(JoinWithSecret),
      Command.resolve(
        JoinWithSecret,
        Message.SucceededLockerAction({
          device: {
            ops: [],
            isDurable: true,
            maybeLocker: Option.some(lockerSummary),
          },
          note: 'This device joined your Locker.',
        }),
      ),
      model(joined => {
        expect(joined.locker._tag).toBe('Linked')
        expect(joined.page._tag === 'Locker' && joined.page.flow).toEqual(
          LockerFlow.Idle(),
        )
        expect(joined.maybeNotice).toEqual(
          Option.some('This device joined your Locker.'),
        )
      }),
      Command.expectExact(SyncLocker),
      Command.resolve(
        SyncLocker,
        Message.SucceededSync({
          summary: { ops: [], pendingCount: 0, usedBytes: 1024, syncedAt: 5 },
        }),
      ),
      model(synced => {
        expect(
          synced.locker._tag === 'Linked' && synced.locker.maybeLastSyncedAt,
        ).toEqual(Option.some(5))
      }),
    )
  })

  test('the joined secret is the one in the pairing link', () => {
    const asking = update(
      initAt(`https://tapes.audetic.link/locker#${pairingFragment(secret)}`),
      Message.SucceededLoadDevice({
        device: { ops: [], isDurable: true, maybeLocker: Option.none() },
      }),
    ).model
    expect(
      asking.page._tag === 'Locker' &&
        asking.page.flow._tag === 'ConfirmPairing' &&
        Redacted.value(asking.page.flow.secret),
    ).toBe(encodeBytes(secret))
  })

  test('a mistyped recovery code is caught before anything leaves the device', () => {
    story(
      update,
      given(booted('https://tapes.audetic.link/locker')),
      message(Message.UpdatedRecoveryInput({ value: 'ABCD EFGH' })),
      message(Message.SubmittedRecoveryCode()),
      model(failed => {
        expect(failed.page._tag === 'Locker' && failed.page.flow._tag).toBe(
          'Failed',
        )
      }),
      Command.expectNone(),
    )
  })

  test('a change made mid-sync queues one more sync instead of overlapping', () => {
    const syncing = modifyFields(booted('https://tapes.audetic.link/'), {
      locker: () =>
        LockerStatus.Linked({
          lockerId: lockerSummary.lockerId,
          pendingCount: 0,
          usedBytes: 0,
          maybeLastSyncedAt: Option.none(),
          sync: SyncState.Syncing({ isQueued: false }),
        }),
    })
    story(
      update,
      given(syncing),
      message(Message.TickedSync()),
      model(queued => {
        expect(queued.locker._tag === 'Linked' && queued.locker.sync).toEqual(
          SyncState.Syncing({ isQueued: true }),
        )
      }),
      Command.expectNone(),
      message(
        Message.SucceededSync({
          summary: { ops: [], pendingCount: 0, usedBytes: 120, syncedAt: 1 },
        }),
      ),
      Command.expectExact(SyncLocker),
      Command.resolve(
        SyncLocker,
        Message.SucceededSync({
          summary: { ops: [], pendingCount: 0, usedBytes: 120, syncedAt: 2 },
        }),
      ),
      model(done => {
        expect(done.locker._tag === 'Linked' && done.locker.sync).toEqual(
          SyncState.Idle(),
        )
      }),
    )
  })
})

describe('Inbox', () => {
  test('marking it read records the new takes of collected Evolution tapes as seen', () => {
    const ref = toRef(Tape.Evolution({ origin: wrens, songId: 'undertow' }))
    const take = (takeId: string, number: number) => ({
      takeId,
      number,
      maybeRecordedAt: Option.none(),
      maybeDurationMs: Option.none(),
      maybeLinerNote: Option.none(),
      isPrimary: false,
      maybeSharedAt: Option.none(),
    })
    const ops = opsOf([
      Edit.Collect({
        ref,
        title: 'Undertow',
        artist: 'Wrens',
        trackCount: 1,
        seenTakes: ['take-1'],
      }),
    ])
    story(
      update,
      given(
        booted('https://tapes.audetic.link/inbox', ops, [
          site(
            wrens,
            'Wrens',
            [],
            [
              {
                ...track('undertow', Option.none()),
                evolution: [take('take-1', 1), take('take-4', 4)],
              },
            ],
          ),
        ]),
      ),
      message(Message.ClickedMarkInboxRead()),
      Command.expectExact(
        RecordEdits({
          edits: [
            Edit.MarkPrefNow({ name: 'inbox.readAt' }),
            Edit.SeeTakes({ ref, seenTakes: ['take-1', 'take-4'] }),
          ],
        }),
      ),
      Command.resolve(
        RecordEdits,
        Message.SucceededRecordEdits({ ops, pendingCount: 0 }),
      ),
    )
  })
})

describe('Explore', () => {
  const card = (
    origin: string,
    friends: ReadonlyArray<{ origin: string; name: string }>,
  ) => ({
    origin,
    name: origin,
    tagline: '',
    maybeCatalogUrl: Option.none(),
    friends,
    evolution: false,
    maybeSoftwareVersion: Option.some('0.5.0'),
  })

  test('following a friend from Explore reads the sites that are now in reach', () => {
    // Wrens → Moth → Lark → Crow. Crow is three hops out until the fan
    // follows Moth.
    const crow = 'https://crow.example'
    story(
      update,
      given(
        booted(
          'https://tapes.audetic.link/explore',
          followOps([{ origin: wrens, name: 'Wrens' }]),
          [site(wrens, 'Wrens', [{ origin: moth, name: 'Moth' }])],
        ),
      ),
      message(
        Message.SucceededLoadCard({
          origin: moth,
          card: card(moth, [{ origin: lark, name: 'Lark' }]),
        }),
      ),
      Command.expectExact(LoadCard({ origin: lark })),
      Command.resolve(
        LoadCard,
        Message.SucceededLoadCard({
          origin: lark,
          card: card(lark, [{ origin: crow, name: 'Crow' }]),
        }),
      ),
      Command.expectNone(),
      message(
        Message.SucceededRecordEdits({
          ops: followOps([
            { origin: wrens, name: 'Wrens' },
            { origin: moth, name: 'Moth' },
          ]),
          pendingCount: 0,
        }),
      ),
      Command.expectExact(LoadCard({ origin: crow })),
      Command.resolve(
        LoadCard,
        Message.FailedLoadCard({ origin: crow, reason: 'down' }),
      ),
    )
  })

  test('a friend whose catalog fails to load is asked for its card', () => {
    // Moth is on the shelf (a saved song), so its catalog is being read; and
    // it's a friend of someone followed, so Explore waits on that.
    const ops = opsOf([
      Edit.Follow({ origin: wrens, name: 'Wrens' }),
      Edit.Save({ origin: moth, songId: 's', title: 'S', artist: 'Moth' }),
    ])
    story(
      update,
      given(
        booted('https://tapes.audetic.link/explore', ops, [
          site(wrens, 'Wrens', [{ origin: moth, name: 'Moth' }]),
        ]),
      ),
      message(
        Message.FailedLoadSite({ origin: moth, reason: 'unreadable catalog' }),
      ),
      Command.expectExact(LoadCard({ origin: moth })),
      Command.resolve(
        LoadCard,
        Message.FailedLoadCard({ origin: moth, reason: 'down' }),
      ),
      model(settled => {
        expect(
          Option.map(Record.get(settled.cards, moth), card => card._tag),
        ).toEqual(Option.some('Failure'))
      }),
    )
  })
})
