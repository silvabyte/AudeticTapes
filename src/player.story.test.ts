import { Option } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { describe, expect, test } from 'vitest'

import {
  LoadTrack,
  Message,
  SEEK_SCALE,
  Scrub,
  Seek,
  type Track,
  initModel,
  playQueue,
  update,
} from './player'

const recordedTrack: Track = {
  src: 'https://wrens.example/api/takes/take-7/audio',
  origin: 'https://wrens.example',
  songId: 'song-7',
  title: 'Ghosts in the snow',
  detail: 'The Wrens · Tidelines',
  maybeDurationMs: Option.some(105_000),
}

const playing = playQueue(initModel(), [recordedTrack], 0).model

describe('player', () => {
  test('a recorded take shows its saved length while the browser reports none', () => {
    expect(playing.durationMs).toBe(105_000)
    story(
      update,
      given(playing),
      message(
        Message.AudioReportedTime({
          positionMs: 10_000,
          maybeDurationMs: Option.none(),
        }),
      ),
      model(reported => {
        expect(reported.positionMs).toBe(10_000)
        expect(reported.durationMs).toBe(105_000)
      }),
      message(
        Message.AudioReportedTime({
          positionMs: 10_250,
          maybeDurationMs: Option.some(105_400),
        }),
      ),
      model(learned => {
        expect(learned.durationMs).toBe(105_400)
      }),
    )
  })

  test('a partial length from the browser never replaces the saved one', () => {
    story(
      update,
      given(playing),
      // NOTE: Safari reports what it has loaded so far for a WebM with no
      // duration: under a second, then a growing figure.
      message(
        Message.AudioReportedTime({
          positionMs: 1_000,
          maybeDurationMs: Option.some(420),
        }),
      ),
      model(reported => {
        expect(reported.durationMs).toBe(105_000)
      }),
      message(
        Message.AudioReportedTime({
          positionMs: 2_000,
          maybeDurationMs: Option.some(Infinity),
        }),
      ),
      model(reported => {
        expect(reported.durationMs).toBe(105_000)
      }),
      message(
        Message.AudioReportedTime({
          positionMs: 3_000,
          maybeDurationMs: Option.some(104_920),
        }),
      ),
      model(learned => {
        expect(learned.durationMs).toBe(104_920)
      }),
    )
  })

  test('a take with no saved length shows what the browser reports', () => {
    const unknownLength: Track = {
      ...recordedTrack,
      maybeDurationMs: Option.none(),
    }
    story(
      update,
      given(playQueue(initModel(), [unknownLength], 0).model),
      message(
        Message.AudioReportedTime({
          positionMs: 0,
          maybeDurationMs: Option.none(),
        }),
      ),
      model(unknown => {
        expect(unknown.durationMs).toBe(0)
      }),
      message(
        Message.AudioReportedTime({
          positionMs: 5_000,
          maybeDurationMs: Option.some(4_000),
        }),
      ),
      model(growing => {
        expect(growing.durationMs).toBe(5_000)
      }),
      message(
        Message.AudioReportedTime({
          positionMs: 6_000,
          maybeDurationMs: Option.some(98_000),
        }),
      ),
      model(learned => {
        expect(learned.durationMs).toBe(98_000)
      }),
    )
  })

  test('dragging moves only the thumb; releasing seeks once to the dragged point', () => {
    story(
      update,
      given(playing),
      message(Message.ChangedSeekPosition({ value: `${SEEK_SCALE / 4}` })),
      model(dragging => {
        expect(dragging.scrub).toEqual(Scrub.Dragging({ positionMs: 26_250 }))
        expect(dragging.positionMs).toBe(0)
      }),
      Command.expectNone(),
      message(
        Message.AudioReportedTime({
          positionMs: 12_000,
          maybeDurationMs: Option.none(),
        }),
      ),
      model(stillDragging => {
        expect(stillDragging.scrub).toEqual(
          Scrub.Dragging({ positionMs: 26_250 }),
        )
      }),
      message(Message.CommittedSeekPosition({ value: `${SEEK_SCALE / 2}` })),
      Command.expectExact(Seek({ positionMs: 52_500 })),
      model(seeking => {
        expect(seeking.scrub).toEqual(Scrub.Seeking({ positionMs: 52_500 }))
      }),
      Command.resolve(Seek, Message.CompletedSeek()),
      message(
        Message.AudioReportedTime({
          positionMs: 12_250,
          maybeDurationMs: Option.none(),
        }),
      ),
      model(stale => {
        expect(stale.scrub).toEqual(Scrub.Seeking({ positionMs: 52_500 }))
      }),
      message(Message.AudioSeeked()),
      message(
        Message.AudioReportedTime({
          positionMs: 52_500,
          maybeDurationMs: Option.none(),
        }),
      ),
      model(settled => {
        expect(settled.scrub).toEqual(Scrub.Idle())
        expect(settled.positionMs).toBe(52_500)
      }),
    )
  })

  test('seeking is clamped to the take and ignored until its length is known', () => {
    story(
      update,
      given(playing),
      message(Message.CommittedSeekPosition({ value: `${SEEK_SCALE * 2}` })),
      Command.expectExact(Seek({ positionMs: 105_000 })),
      Command.resolve(Seek, Message.CompletedSeek()),
    )
    story(
      update,
      given(
        playQueue(
          initModel(),
          [{ ...recordedTrack, maybeDurationMs: Option.none() }],
          0,
        ).model,
      ),
      message(Message.ChangedSeekPosition({ value: '500' })),
      message(Message.CommittedSeekPosition({ value: '500' })),
      Command.expectNone(),
      model(unknown => {
        expect(unknown.scrub).toEqual(Scrub.Idle())
        expect(unknown.positionMs).toBe(0)
      }),
    )
  })

  test('starting a track loads it with its saved length', () => {
    const started = playQueue(initModel(), [recordedTrack], 0)
    expect(Array.from(started.commands ?? [], command => command.name)).toEqual(
      [LoadTrack.name],
    )
  })

  test('lock-screen pause and play never toggle the wrong way', () => {
    const paused = update(playing, Message.AudioPaused()).model
    story(
      update,
      given(paused),
      message(Message.RemoteRequestedPause()),
      Command.expectNone(),
      model(still => {
        expect(still.playback._tag).toBe('Paused')
      }),
    )
    const started = update(playing, Message.AudioStartedPlaying()).model
    story(
      update,
      given(started),
      message(Message.RemoteRequestedPlay()),
      Command.expectNone(),
      model(still => {
        expect(still.playback._tag).toBe('Playing')
      }),
    )
  })

  test('the lock screen can seek', () => {
    story(
      update,
      given(playing),
      message(Message.RemoteRequestedSeek({ positionMs: 30_000 })),
      Command.expectExact(Seek({ positionMs: 30_000 })),
      model(seeking => {
        expect(seeking.scrub).toEqual(Scrub.Seeking({ positionMs: 30_000 }))
      }),
      Command.resolve(Seek, Message.CompletedSeek()),
    )
  })

  test('the lock screen’s next is offered only when there is a next song', () => {
    const second: Track = {
      ...recordedTrack,
      src: 'https://wrens.example/api/takes/take-8/audio',
      songId: 'song-8',
    }
    const loadArgs = (index: number) =>
      Array.from(
        playQueue(initModel(), [recordedTrack, second], index).commands ?? [],
        command => command.args,
      )
    expect(loadArgs(0)).toEqual([
      { track: recordedTrack, hasPrevious: true, hasNext: true },
    ])
    expect(loadArgs(1)).toEqual([
      { track: second, hasPrevious: true, hasNext: false },
    ])
    story(
      update,
      given(playQueue(initModel(), [recordedTrack, second], 1).model),
      message(Message.RemoteRequestedNext()),
      Command.expectNone(),
    )
  })
})
