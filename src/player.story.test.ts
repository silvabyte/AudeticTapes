import { Option } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { describe, expect, test } from 'vitest'

import {
  LoadTrack,
  Message,
  Pause,
  SEEK_SCALE,
  Scrub,
  Seek,
  StopAudio,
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

  const second: Track = {
    ...recordedTrack,
    src: 'https://wrens.example/api/takes/take-8/audio',
    songId: 'song-8',
    title: 'Low tide',
  }
  const third: Track = {
    ...recordedTrack,
    src: 'https://wrens.example/api/takes/take-9/audio',
    songId: 'song-9',
    title: 'Salt',
  }
  const tape = [recordedTrack, second, third]
  // The first song of the tape, heard playing.
  const playingTape = update(
    playQueue(initModel(), tape, 0).model,
    Message.AudioStartedPlaying(),
  ).model

  test('a song that ends starts the next one, and the last one stops the tape', () => {
    story(
      update,
      given(playingTape),
      message(Message.AudioEnded()),
      Command.expectExact(
        LoadTrack({ track: second, hasPrevious: true, hasNext: true }),
      ),
      model(next => {
        expect(next.index).toBe(1)
        expect(next.playback._tag).toBe('Loading')
      }),
      Command.resolve(LoadTrack, Message.CompletedLoadTrack()),
    )
    story(
      update,
      given(
        update(
          playQueue(initModel(), tape, 2).model,
          Message.AudioStartedPlaying(),
        ).model,
      ),
      message(Message.AudioEnded()),
      Command.expectNone(),
      model(ended => {
        expect(ended.index).toBe(2)
        expect(ended.playback._tag).toBe('Stopped')
        expect(ended.positionMs).toBe(0)
      }),
    )
  })

  test('the song before ending just as Next is tapped doesn’t skip a song', () => {
    story(
      update,
      given(playingTape),
      message(Message.ClickedNext()),
      Command.expectExact(
        LoadTrack({ track: second, hasPrevious: true, hasNext: true }),
      ),
      Command.resolve(LoadTrack, Message.CompletedLoadTrack()),
      message(Message.AudioEnded()),
      Command.expectNone(),
      model(still => {
        expect(still.index).toBe(1)
      }),
    )
  })

  test('a song that reports playing after Close doesn’t bring the player back', () => {
    story(
      update,
      given(playingTape),
      message(Message.ClickedClose()),
      Command.resolve(StopAudio, Message.CompletedStopAudio()),
      message(Message.AudioStartedPlaying()),
      model(closed => {
        expect(closed.queue).toEqual([])
        expect(closed.playback._tag).toBe('Stopped')
      }),
    )
  })

  test('⏮ restarts a song that is under way, and goes back from one that just began', () => {
    const onSecond = update(
      playQueue(initModel(), tape, 1).model,
      Message.AudioStartedPlaying(),
    ).model
    story(
      update,
      given(onSecond),
      message(
        Message.AudioReportedTime({
          positionMs: 40_000,
          maybeDurationMs: Option.none(),
        }),
      ),
      message(Message.ClickedPrevious()),
      Command.expectExact(Seek({ positionMs: 0 })),
      model(restarted => {
        expect(restarted.index).toBe(1)
      }),
      Command.resolve(Seek, Message.CompletedSeek()),
    )
    story(
      update,
      given(onSecond),
      message(Message.ClickedPrevious()),
      Command.expectExact(
        LoadTrack({ track: recordedTrack, hasPrevious: true, hasNext: true }),
      ),
      model(back => {
        expect(back.index).toBe(0)
      }),
      Command.resolve(LoadTrack, Message.CompletedLoadTrack()),
    )
  })

  test('a song that can’t be played says so, and ▶ tries it again', () => {
    story(
      update,
      given(playingTape),
      message(Message.AudioFailed()),
      model(failed => {
        expect(failed.playback._tag).toBe('Failed')
      }),
      message(Message.ClickedTogglePlay()),
      Command.expectExact(
        LoadTrack({ track: recordedTrack, hasPrevious: true, hasNext: true }),
      ),
      Command.resolve(LoadTrack, Message.CompletedLoadTrack()),
    )
  })

  test('a song that runs out of what has arrived says it is buffering until it goes on', () => {
    story(
      update,
      given(playingTape),
      message(Message.AudioStartedWaiting()),
      model(waiting => {
        expect(waiting.playback._tag).toBe('Buffering')
      }),
      message(Message.AudioStartedPlaying()),
      model(resumed => {
        expect(resumed.playback._tag).toBe('Playing')
      }),
    )
  })

  test('a buffering song can be paused, and still moves on when it ends', () => {
    const buffering = update(playingTape, Message.AudioStartedWaiting()).model
    story(
      update,
      given(buffering),
      message(Message.ClickedTogglePlay()),
      Command.expectExact(Pause),
      Command.resolve(Pause, Message.CompletedPause()),
    )
    story(
      update,
      given(buffering),
      message(Message.AudioEnded()),
      Command.expectExact(
        LoadTrack({ track: second, hasPrevious: true, hasNext: true }),
      ),
      Command.resolve(LoadTrack, Message.CompletedLoadTrack()),
    )
  })

  test('a song that hasn’t started yet stays loading while it waits for data', () => {
    story(
      update,
      given(playQueue(initModel(), tape, 0).model),
      message(Message.AudioStartedWaiting()),
      model(loading => {
        expect(loading.playback._tag).toBe('Loading')
      }),
    )
  })

  test('the seek bar’s keys move by seconds a listener can use, within the song', () => {
    const at = (positionMs: number) =>
      update(
        playingTape,
        Message.AudioReportedTime({
          positionMs,
          maybeDurationMs: Option.none(),
        }),
      ).model
    story(
      update,
      given(at(10_000)),
      message(Message.PressedSeekKey({ deltaMs: 5000 })),
      Command.expectExact(Seek({ positionMs: 15_000 })),
      Command.resolve(Seek, Message.CompletedSeek()),
      // The bar shows where it is going, so a held key keeps adding up.
      message(Message.PressedSeekKey({ deltaMs: 5000 })),
      Command.expectExact(Seek({ positionMs: 20_000 })),
      Command.resolve(Seek, Message.CompletedSeek()),
    )
    story(
      update,
      given(at(2000)),
      message(Message.PressedSeekKey({ deltaMs: -5000 })),
      Command.expectExact(Seek({ positionMs: 0 })),
      Command.resolve(Seek, Message.CompletedSeek()),
    )
    story(
      update,
      given(at(100_000)),
      message(Message.PressedSeekKey({ deltaMs: 30_000 })),
      Command.expectExact(Seek({ positionMs: 105_000 })),
      Command.resolve(Seek, Message.CompletedSeek()),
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
