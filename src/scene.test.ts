import { Option } from 'effect'
import { Command, click, expect, given, role, scene, text } from 'foldkit/scene'
import { describe, test } from 'vitest'

import { Message } from './message'
import { booted, followOps, moth, site, track, wrens } from './test/fixtures'
import { CreateLocker, RecordEdits, SyncLocker, update } from './update'
import { view } from './view/layout'

describe('app', () => {
  test('a new fan sees an empty shelf with a way to add an artist', () => {
    scene(
      { update, view },
      given(booted('https://tapes.audetic.link/')),
      expect(text('An empty shelf')).toExist(),
      expect(role('link', { name: '+ Add an artist' })).toExist(),
    )
  })

  test('starting a Locker turns sync on and offers the pairing code', () => {
    scene(
      { update, view },
      given(booted('https://tapes.audetic.link/locker')),
      expect(text('Only on this device')).toExist(),
      click(role('button', { name: '+ Start a Locker' })),
      expect(text('◌ Making your Locker…')).toExist(),
      Command.resolve(
        CreateLocker,
        Message.SucceededLockerAction({
          device: {
            ops: [],
            isDurable: true,
            maybeLocker: Option.some({
              lockerId: 'L'.repeat(43),
              pendingCount: 0,
            }),
          },
          note: 'Your Locker is ready.',
        }),
      ),
      Command.resolve(
        SyncLocker,
        Message.SucceededSync({
          summary: { ops: [], pendingCount: 0, usedBytes: 1024, syncedAt: 5 },
        }),
      ),
      expect(text('This Locker')).toExist(),
      expect(
        role('button', { name: 'Show pairing code & Locker card' }),
      ).toExist(),
      expect(role('button', { name: '↻ Sync now' })).toExist(),
    )
  })

  test('Explore offers to follow a friend of someone you follow', () => {
    scene(
      { update, view },
      given(
        booted(
          'https://tapes.audetic.link/explore',
          followOps([{ origin: wrens, name: 'Wrens' }]),
          [
            site(wrens, 'Wrens', [{ origin: moth, name: 'Moth' }]),
            site(moth, 'Moth', []),
          ],
        ),
      ),
      expect(text('Moth')).toExist(),
      click(role('button', { name: 'Follow Moth' })),
      Command.expectExact(RecordEdits),
      Command.resolve(
        RecordEdits,
        Message.FailedRecordEdits({ reason: 'disk full' }),
      ),
      expect(text('That change couldn’t be saved: disk full')).toExist(),
    )
  })

  test('a tape saved before its artist changed it offers to save what is new', () => {
    const ref = `${wrens}/song/a`
    const savedBefore = update(
      booted(
        `https://tapes.audetic.link/tape?ref=${encodeURIComponent(ref)}`,
        [],
        [site(wrens, 'Wrens', [], [track('a', Option.none())])],
      ),
      Message.SucceededLoadDownloads({
        tapes: [
          {
            ref,
            title: 'Song a',
            artist: 'Wrens',
            tracks: [
              {
                src: `${wrens}/api/takes/an-earlier-take/audio`,
                origin: wrens,
                songId: 'a',
                title: 'Song a',
                detail: 'Wrens',
                maybeDurationMs: Option.none(),
              },
            ],
            bytes: 1000,
            savedAt: 1,
            isComplete: true,
          },
        ],
      }),
    ).model
    scene(
      { update, view },
      given(savedBefore),
      expect(text('Offline · 1 new not saved')).toExist(),
      expect(role('button', { name: 'Save 1 new song offline' })).toBeEnabled(),
    )
  })

  test('an Evolution tape can be collected once its takes are known', () => {
    const href = `https://tapes.audetic.link/tape?ref=${encodeURIComponent(
      `${wrens}/evolution/evo`,
    )}`
    const evolution = {
      ...track('evo', Option.none()),
      evolution: [
        {
          takeId: 'take-1',
          number: 1,
          maybeRecordedAt: Option.none(),
          maybeSharedAt: Option.none(),
          maybeDurationMs: Option.none(),
          maybeLinerNote: Option.none(),
          isPrimary: true,
        },
      ],
    }
    scene(
      { update, view },
      given(booted(href)),
      expect(role('button', { name: '+ Collect' })).toBeDisabled(),
    )
    scene(
      { update, view },
      given(booted(href, [], [site(wrens, 'Wrens', [], [evolution])])),
      expect(role('button', { name: '+ Collect' })).toBeEnabled(),
    )
  })
})
