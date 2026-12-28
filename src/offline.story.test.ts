import { Option, Record } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { describe, expect, test } from 'vitest'

import { Message } from './message'
import { Download, type Model } from './model'
import { decodeTape, encodeTape } from './offline/store'
import { booted, wrens } from './test/fixtures'
import { type Track } from './track'
import {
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
        SaveTrack({ ref: albumRef, src: tracks[0]?.src ?? '' }),
        RequestPersistence(),
      ),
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
            },
            {
              ref: singleRef,
              title: 'Song a',
              artist: 'Wrens',
              tracks: [take('a')],
              bytes: 1000,
              savedAt: 2,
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
    }
    expect(decodeTape(encodeTape(tape))).toEqual(Option.some(tape))
  })

  test('a damaged record is skipped, not fatal', () => {
    expect(decodeTape('{"ref":1}')).toEqual(Option.none())
    expect(decodeTape(42)).toEqual(Option.none())
  })
})
