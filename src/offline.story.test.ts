import { Option, Record } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { describe, expect, test } from 'vitest'

import { Message } from './message'
import { Download, type Model } from './model'
import { decodeTape, encodeTape } from './offline/store'
import { booted, wrens } from './test/fixtures'
import { type Track } from './track'
import {
  NoteSaving,
  RecordDownload,
  RemoveAudio,
  RemoveDownload,
  RequestPersistence,
  SaveTrack,
  update,
} from './update'

const take = (id: string): Track => ({
  src: `${wrens}/api/takes/${id}/audio`,
  origin: wrens,
  songId: `song-${id}`,
  title: `Song ${id}`,
  detail: 'Wrens · Tidelines',
  maybeDurationMs: Option.some(180_000),
})

const albumRef = `${wrens}/album/tidelines`
const singleRef = `${wrens}/song/song-a`
const tracks = [take('a'), take('b')]

const saveAlbum = Message.ClickedSaveOffline({
  ref: albumRef,
  title: 'Tidelines',
  artist: 'Wrens',
  tracks,
})

const downloadOf = (current: Model, ref: string) =>
  Record.get(current.downloads, ref)

describe('saving a tape for offline listening', () => {
  test('a tape saved before its artist changed it is gone through again, and songs it lost are let go', () => {
    const now = [take('a'), take('c')]
    story(
      update,
      given(booted('https://tapes.audetic.link/')),
      message(
        Message.SucceededLoadDownloads({
          tapes: [
            {
              ref: albumRef,
              title: 'Tidelines',
              artist: 'Wrens',
              tracks,
              bytes: 3000,
              savedAt: 1,
              isComplete: true,
            },
            {
              ref: singleRef,
              title: 'Song a',
              artist: 'Wrens',
              tracks: [take('a')],
              bytes: 1000,
              savedAt: 2,
              isComplete: true,
            },
          ],
        }),
      ),
      message(
        Message.ClickedSaveOffline({
          ref: albumRef,
          title: 'Tidelines',
          artist: 'Wrens',
          tracks: now,
        }),
      ),
      Command.expectExact(
        NoteSaving({
          ref: albumRef,
          title: 'Tidelines',
          artist: 'Wrens',
          tracks: now,
        }),
        SaveTrack({ ref: albumRef, src: take('a').src }),
        RequestPersistence(),
        // Song b left the tape. Song a stays: the tape still has it.
        RemoveAudio({ srcs: [take('b').src] }),
      ),
      Command.resolve(NoteSaving, Message.CompletedNoteSaving()),
      Command.resolve(
        RequestPersistence,
        Message.CompletedRequestPersistence({ isPersisted: true }),
      ),
      Command.resolve(RemoveAudio, Message.CompletedRemoveAudio()),
      Command.resolve(
        SaveTrack,
        Message.SucceededSaveTrack({
          ref: albumRef,
          src: take('a').src,
          bytes: 1000,
        }),
      ),
      Command.expectExact(SaveTrack({ ref: albumRef, src: take('c').src })),
      Command.resolve(
        SaveTrack,
        Message.FailedSaveTrack({
          ref: albumRef,
          src: take('c').src,
          reason: 'offline',
        }),
      ),
    )
  })

  test('saves one song at a time, then records the tape', () => {
    story(
      update,
      given(booted('https://tapes.audetic.link/')),
      message(saveAlbum),
      model(saving => {
        expect(downloadOf(saving, albumRef)).toEqual(
          Option.some(
            Download.Saving({
              title: 'Tidelines',
              artist: 'Wrens',
              tracks,
              done: 0,
              bytes: 0,
            }),
          ),
        )
      }),
      Command.expectExact(
        NoteSaving({
          ref: albumRef,
          title: 'Tidelines',
          artist: 'Wrens',
          tracks,
        }),
        SaveTrack({ ref: albumRef, src: tracks[0]?.src ?? '' }),
        RequestPersistence(),
      ),
      Command.resolve(NoteSaving, Message.CompletedNoteSaving()),
      Command.resolve(
        RequestPersistence,
        Message.CompletedRequestPersistence({ isPersisted: true }),
      ),
      Command.resolve(
        SaveTrack,
        Message.SucceededSaveTrack({
          ref: albumRef,
          src: tracks[0]?.src ?? '',
          bytes: 1000,
        }),
      ),
      Command.expectExact(
        SaveTrack({ ref: albumRef, src: tracks[1]?.src ?? '' }),
      ),
      Command.resolve(
        SaveTrack,
        Message.SucceededSaveTrack({
          ref: albumRef,
          src: tracks[1]?.src ?? '',
          bytes: 2000,
        }),
      ),
      Command.expectExact(
        RecordDownload({
          ref: albumRef,
          title: 'Tidelines',
          artist: 'Wrens',
          tracks,
          bytes: 3000,
        }),
      ),
      Command.resolve(
        RecordDownload,
        Message.SucceededRecordDownload({ ref: albumRef, savedAt: 42 }),
      ),
      model(saved => {
        expect(downloadOf(saved, albumRef)).toEqual(
          Option.some(
            Download.Saved({
              title: 'Tidelines',
              artist: 'Wrens',
              tracks,
              bytes: 3000,
              savedAt: 42,
            }),
          ),
        )
      }),
    )
  })

  test('a failed song stops the save; Retry picks up where it stopped', () => {
    story(
      update,
      given(booted('https://tapes.audetic.link/')),
      message(saveAlbum),
      Command.resolve(NoteSaving, Message.CompletedNoteSaving()),
      Command.resolve(
        RequestPersistence,
        Message.CompletedRequestPersistence({ isPersisted: false }),
      ),
      Command.resolve(
        SaveTrack,
        Message.SucceededSaveTrack({
          ref: albumRef,
          src: tracks[0]?.src ?? '',
          bytes: 1000,
        }),
      ),
      Command.resolve(
        SaveTrack,
        Message.FailedSaveTrack({
          ref: albumRef,
          src: tracks[1]?.src ?? '',
          reason: 'offline',
        }),
      ),
      model(failed => {
        const download = downloadOf(failed, albumRef)
        expect(Option.map(download, ({ _tag }) => _tag)).toEqual(
          Option.some('Failed'),
        )
      }),
      Command.expectNone(),
      message(Message.ClickedRetrySave({ ref: albumRef })),
      Command.expectExact(
        SaveTrack({ ref: albumRef, src: tracks[1]?.src ?? '' }),
      ),
      Command.resolve(
        SaveTrack,
        Message.SucceededSaveTrack({
          ref: albumRef,
          src: tracks[1]?.src ?? '',
          bytes: 2000,
        }),
      ),
      Command.expectExact(
        RecordDownload({
          ref: albumRef,
          title: 'Tidelines',
          artist: 'Wrens',
          tracks,
          bytes: 3000,
        }),
      ),
      Command.resolve(
        RecordDownload,
        Message.SucceededRecordDownload({ ref: albumRef, savedAt: 1 }),
      ),
    )
  })

  test('cancelling mid-save removes what was saved so far', () => {
    const saving = update(booted('https://tapes.audetic.link/'), saveAlbum)
    story(
      update,
      given(saving.model),
      message(Message.ClickedRemoveOffline({ ref: albumRef })),
      Command.expectExact(
        RemoveDownload({
          ref: albumRef,
          srcs: [tracks[0]?.src ?? '', tracks[1]?.src ?? ''],
        }),
      ),
      Command.resolve(
        RemoveDownload,
        Message.CompletedRemoveOffline({ ref: albumRef }),
      ),
      model(cancelled => {
        expect(downloadOf(cancelled, albumRef)).toEqual(Option.none())
      }),
    )
  })

  test('a song that arrives after its tape was cancelled is thrown away', () => {
    story(
      update,
      given(booted('https://tapes.audetic.link/')),
      message(
        Message.SucceededSaveTrack({
          ref: albumRef,
          src: tracks[0]?.src ?? '',
          bytes: 1000,
        }),
      ),
      Command.expectExact(RemoveAudio({ srcs: [tracks[0]?.src ?? ''] })),
      Command.resolve(RemoveAudio, Message.CompletedRemoveAudio()),
    )
  })

  test('removing a tape keeps songs another saved tape still holds', () => {
    story(
      update,
      given(booted('https://tapes.audetic.link/')),
      message(
        Message.SucceededLoadDownloads({
          tapes: [
            {
              ref: albumRef,
              title: 'Tidelines',
              artist: 'Wrens',
              tracks,
              bytes: 3000,
              savedAt: 1,
              isComplete: true,
            },
            {
              ref: singleRef,
              title: 'Song a',
              artist: 'Wrens',
              tracks: [take('a')],
              bytes: 1000,
              savedAt: 2,
              isComplete: true,
            },
          ],
        }),
      ),
      message(Message.ClickedRemoveOffline({ ref: albumRef })),
      Command.expectExact(
        RemoveDownload({ ref: albumRef, srcs: [tracks[1]?.src ?? ''] }),
      ),
      Command.resolve(
        RemoveDownload,
        Message.CompletedRemoveOffline({ ref: albumRef }),
      ),
      model(removed => {
        expect(Record.keys(removed.downloads)).toEqual([singleRef])
      }),
    )
  })

  test('saving again while the last copy is still being removed waits', () => {
    const saving = update(booted('https://tapes.audetic.link/'), saveAlbum)
    const removing = update(
      saving.model,
      Message.ClickedRemoveOffline({ ref: albumRef }),
    )
    story(
      update,
      given(removing.model),
      message(saveAlbum),
      Command.expectNone(),
      model(waiting => {
        expect(downloadOf(waiting, albumRef)).toEqual(Option.none())
        expect(Option.isSome(waiting.maybeNotice)).toBe(true)
      }),
      message(Message.CompletedRemoveOffline({ ref: albumRef })),
      message(saveAlbum),
      Command.expectHas(
        SaveTrack({ ref: albumRef, src: tracks[0]?.src ?? '' }),
      ),
      Command.resolve(NoteSaving, Message.CompletedNoteSaving()),
      Command.resolve(
        RequestPersistence,
        Message.CompletedRequestPersistence({ isPersisted: true }),
      ),
      Command.resolve(
        SaveTrack,
        Message.FailedSaveTrack({
          ref: albumRef,
          src: tracks[0]?.src ?? '',
          reason: 'offline',
        }),
      ),
    )
  })

  test('a late failure from a cancelled save doesn’t stop the next one', () => {
    // Saving again from track a, after the fan cancelled a save that was
    // on track b; that cancelled request for b fails late.
    const savingAgain: Model = {
      ...booted('https://tapes.audetic.link/'),
      downloads: {
        [albumRef]: Download.Saving({
          title: 'Tidelines',
          artist: 'Wrens',
          tracks,
          done: 0,
          bytes: 0,
        }),
      },
    }
    const stateOf = (current: Model) =>
      Option.map(downloadOf(current, albumRef), ({ _tag }) => _tag)
    story(
      update,
      given(savingAgain),
      message(
        Message.FailedSaveTrack({
          ref: albumRef,
          src: tracks[1]?.src ?? '',
          reason: 'offline',
        }),
      ),
      model(current => {
        expect(stateOf(current)).toEqual(Option.some('Saving'))
      }),
      message(
        Message.FailedSaveTrack({
          ref: albumRef,
          src: tracks[0]?.src ?? '',
          reason: 'offline',
        }),
      ),
      model(current => {
        expect(stateOf(current)).toEqual(Option.some('Failed'))
      }),
    )
  })

  test('a save the app closed in the middle of comes back, ready to retry', () => {
    story(
      update,
      given(booted('https://tapes.audetic.link/')),
      message(
        Message.SucceededLoadDownloads({
          tapes: [
            {
              ref: albumRef,
              title: 'Tidelines',
              artist: 'Wrens',
              tracks,
              bytes: 0,
              savedAt: 1,
              isComplete: false,
            },
          ],
        }),
      ),
      model(restored => {
        expect(
          Option.map(downloadOf(restored, albumRef), ({ _tag }) => _tag),
        ).toEqual(Option.some('Failed'))
      }),
      message(Message.ClickedRetrySave({ ref: albumRef })),
      Command.expectExact(
        SaveTrack({ ref: albumRef, src: tracks[0]?.src ?? '' }),
      ),
      Command.resolve(
        SaveTrack,
        Message.FailedSaveTrack({
          ref: albumRef,
          src: tracks[0]?.src ?? '',
          reason: 'offline',
        }),
      ),
    )
  })

  test('a tape with nothing playable says so instead of saving', () => {
    story(
      update,
      given(booted('https://tapes.audetic.link/')),
      message(
        Message.ClickedSaveOffline({
          ref: albumRef,
          title: 'Tidelines',
          artist: 'Wrens',
          tracks: [],
        }),
      ),
      Command.expectNone(),
      model(noticed => {
        expect(Option.isSome(noticed.maybeNotice)).toBe(true)
        expect(Record.isEmptyRecord(noticed.downloads)).toBe(true)
      }),
    )
  })
})

describe('the saved-tape record', () => {
  test('round-trips through its stored form', () => {
    const tape = {
      ref: albumRef,
      title: 'Tidelines',
      artist: 'Wrens',
      tracks: [take('a'), { ...take('b'), maybeDurationMs: Option.none() }],
      bytes: 3000,
      savedAt: 7,
      isComplete: false,
    }
    expect(decodeTape(encodeTape(tape))).toEqual(Option.some(tape))
  })

  test('a record from before unfinished saves were noted counts as complete', () => {
    const { isComplete: _, ...older } = JSON.parse(
      encodeTape({
        ref: albumRef,
        title: 'Tidelines',
        artist: 'Wrens',
        tracks: [],
        bytes: 0,
        savedAt: 1,
        isComplete: false,
      }),
    )
    expect(
      Option.map(decodeTape(JSON.stringify(older)), tape => tape.isComplete),
    ).toEqual(Option.some(true))
  })

  test('a damaged record is skipped, not fatal', () => {
    expect(decodeTape('{"ref":1}')).toEqual(Option.none())
    expect(decodeTape(42)).toEqual(Option.none())
  })
})
