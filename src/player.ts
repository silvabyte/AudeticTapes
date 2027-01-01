import {
  Array,
  Effect,
  Match,
  Number,
  Option,
  Queue,
  Schema,
  Stream,
} from 'effect'
import { Command, type ManagedResource, Submodel, type Update } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { makeNativeOutput } from './audio/native'
import { type AudioEvent, AudioOutput } from './audio/output'
import { hasNativeAudio } from './audio/plugin'
import { makeWebOutput } from './audio/web'
import { formatDuration } from './format'
import { Track } from './track'
import { DOT, dotted } from './view/dotted'

// DOMAIN

export { Track, isSameRecording } from './track'

export { AudioOutput, type AudioOutputService } from './audio/output'

// MODEL

export const Playback = defineTaggedUnion({
  Stopped: {},
  // A song was asked for and hasn't started yet.
  Loading: {},
  Playing: {},
  // A song that was playing ran out of what has arrived and waits for more.
  Buffering: {},
  Paused: {},
  Failed: { reason: Schema.String },
})
export type Playback = typeof Playback.Type

export const AudioState = defineTaggedUnion({
  Starting: {},
  Ready: {},
  Unavailable: { reason: Schema.String },
})
export type AudioState = typeof AudioState.Type

// NOTE: While the seek bar is held, the thumb follows the finger and the
// audio keeps its own time; one seek is sent on release. Until the audio
// reports that seek finished, the bar keeps showing the target so late time
// reports cannot snap the thumb back.
export const Scrub = defineTaggedUnion({
  Idle: {},
  Dragging: { positionMs: Schema.Number },
  Seeking: { positionMs: Schema.Number },
})
export type Scrub = typeof Scrub.Type

export const Model = Schema.Struct({
  audio: AudioState,
  queue: Schema.Array(Track),
  index: Schema.Number,
  playback: Playback,
  positionMs: Schema.Number,
  durationMs: Schema.Number,
  scrub: Scrub,
})
export type Model = typeof Model.Type

export const initModel = (): Model => ({
  audio: AudioState.Starting(),
  queue: [],
  index: 0,
  playback: Playback.Stopped(),
  positionMs: 0,
  durationMs: 0,
  scrub: Scrub.Idle(),
})

// MESSAGE

export const Message = defineMessageUnion({
  ClickedTogglePlay: {},
  ClickedNext: {},
  ClickedPrevious: {},
  ClickedClose: {},
  ClickedTrack: { index: Schema.Number },
  ChangedSeekPosition: { value: Schema.String },
  CommittedSeekPosition: { value: Schema.String },
  PressedSeekKey: { deltaMs: Schema.Number },
  AudioReportedTime: {
    positionMs: Schema.Number,
    maybeDurationMs: Schema.Option(Schema.Number),
  },
  AudioSeeked: {},
  AudioStartedPlaying: {},
  AudioStartedWaiting: {},
  AudioPaused: {},
  AudioEnded: {},
  AudioFailed: {},
  RemoteRequestedPlay: {},
  RemoteRequestedPause: {},
  RemoteRequestedNext: {},
  RemoteRequestedPrevious: {},
  RemoteRequestedSeek: { positionMs: Schema.Number },
  CompletedLoadTrack: {},
  CompletedResume: {},
  CompletedPause: {},
  CompletedSeek: {},
  CompletedStopAudio: {},
  FailedPlay: { reason: Schema.String },
})
export type Message = typeof Message.Type

// COMMAND

const describePlayError = (error: unknown): string =>
  error instanceof Error && error.name === 'NotAllowedError'
    ? 'Tap play to start audio.'
    : 'This song could not be played. The artist’s site may be offline.'

export const LoadTrack = Command.define('LoadTrack', {
  args: {
    track: Track,
    hasPrevious: Schema.Boolean,
    hasNext: Schema.Boolean,
  },
  messages: [Message.CompletedLoadTrack, Message.FailedPlay],
  execute: ({ track, hasPrevious, hasNext }) =>
    AudioOutput.get.pipe(
      Effect.flatMap(output =>
        Effect.tryPromise({
          try: () =>
            output.load(
              track.src,
              {
                title: track.title,
                artist: track.detail,
                album: 'Audetic Tapes',
                knownDurationMs: Option.getOrElse(
                  track.maybeDurationMs,
                  () => 0,
                ),
              },
              { hasPrevious, hasNext },
            ),
          catch: describePlayError,
        }),
      ),
      Effect.as(Message.CompletedLoadTrack()),
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.succeed(
          Message.FailedPlay({ reason: 'Audio is still starting.' }),
        ),
      ),
      Effect.catch(reason => Effect.succeed(Message.FailedPlay({ reason }))),
    ),
})

const Resume = Command.define('Resume', {
  messages: [Message.CompletedResume, Message.FailedPlay],
  execute: AudioOutput.get.pipe(
    Effect.flatMap(output =>
      Effect.tryPromise({
        try: () => output.resume(),
        catch: describePlayError,
      }),
    ),
    Effect.as(Message.CompletedResume()),
    Effect.catchTag('ResourceNotAvailable', () =>
      Effect.succeed(
        Message.FailedPlay({ reason: 'Audio is still starting.' }),
      ),
    ),
    Effect.catch(reason => Effect.succeed(Message.FailedPlay({ reason }))),
  ),
})

export const Pause = Command.define('Pause', {
  messages: [Message.CompletedPause],
  execute: AudioOutput.get.pipe(
    Effect.tap(output => Effect.sync(() => output.pause())),
    Effect.as(Message.CompletedPause()),
    Effect.orElseSucceed(() => Message.CompletedPause()),
  ),
})

export const StopAudio = Command.define('StopAudio', {
  messages: [Message.CompletedStopAudio],
  execute: AudioOutput.get.pipe(
    Effect.tap(output => Effect.sync(() => output.stop())),
    Effect.as(Message.CompletedStopAudio()),
    Effect.orElseSucceed(() => Message.CompletedStopAudio()),
  ),
})

export const Seek = Command.define('Seek', {
  args: { positionMs: Schema.Number },
  messages: [Message.CompletedSeek],
  execute: ({ positionMs }) =>
    AudioOutput.get.pipe(
      Effect.tap(output => Effect.sync(() => output.seek(positionMs))),
      Effect.as(Message.CompletedSeek()),
      Effect.orElseSucceed(() => Message.CompletedSeek()),
    ),
})

// UPDATE

export type UpdateReturn = Update.Return<
  Model,
  Message,
  ManagedResource.ServiceOf<typeof AudioOutput>
>

const currentTrack = (model: Model): Option.Option<Track> =>
  Array.get(model.queue, model.index)

const knownDurationMs = (track: Track): number =>
  Option.getOrElse(track.maybeDurationMs, () => 0)

const startTrackAt = (model: Model, index: number): UpdateReturn =>
  Option.match(Array.get(model.queue, index), {
    onNone: () => ({
      model: modifyFields(model, {
        playback: () => Playback.Stopped(),
        scrub: () => Scrub.Idle(),
      }),
      commands: [StopAudio()],
    }),
    onSome: track => ({
      model: modifyFields(model, {
        index: () => index,
        playback: () => Playback.Loading(),
        positionMs: () => 0,
        durationMs: () => knownDurationMs(track),
        scrub: () => Scrub.Idle(),
      }),
      commands: [
        LoadTrack({
          track,
          hasPrevious: true,
          hasNext: index + 1 < model.queue.length,
        }),
      ],
    }),
  })

export const playQueue = (
  model: Model,
  queue: ReadonlyArray<Track>,
  startIndex: number,
): UpdateReturn =>
  startTrackAt(modifyFields(model, { queue: () => queue }), startIndex)

const hasNext = (model: Model): boolean => model.index + 1 < model.queue.length

const RESTART_THRESHOLD_MS = 3000

// NOTE: The seek bar runs on a fixed scale rather than milliseconds, so its
// max never changes under a dragging thumb and the browser never clamps the
// value against a stale max while the duration is still being learned.
export const SEEK_SCALE = 1000

const seekValueToMs = (model: Model, value: string): number =>
  Number.clamp(
    (globalThis.Number(value) / SEEK_SCALE) * model.durationMs || 0,
    { minimum: 0, maximum: model.durationMs },
  )

// NOTE: Takes recorded before the server rewrote browser WebM carry no
// duration, and browsers report Infinity, or (Safari) the length of what has
// loaded so far, which can read 00:00 for the whole song. The duration saved
// with the take is the truth; the browser's figure only refines it when the
// two roughly agree, or stands in when nothing was saved.
const DURATION_TOLERANCE_RATIO = 0.05
const DURATION_TOLERANCE_MIN_MS = 1500

const isPlausibleDuration = (reportedMs: number, knownMs: number): boolean =>
  Math.abs(reportedMs - knownMs) <=
  Math.max(DURATION_TOLERANCE_MIN_MS, knownMs * DURATION_TOLERANCE_RATIO)

const reportedDurationMs = (
  model: Model,
  positionMs: number,
  maybeDurationMs: Option.Option<number>,
): number => {
  const maybeReported = Option.filter(
    maybeDurationMs,
    durationMs => globalThis.Number.isFinite(durationMs) && durationMs > 0,
  )
  const knownMs = Option.match(currentTrack(model), {
    onNone: () => 0,
    onSome: knownDurationMs,
  })
  if (knownMs > 0) {
    return Option.getOrElse(
      Option.filter(maybeReported, reportedMs =>
        isPlausibleDuration(reportedMs, knownMs),
      ),
      () => knownMs,
    )
  }
  return Option.match(maybeReported, {
    onNone: () => model.durationMs,
    onSome: reportedMs => Math.max(reportedMs, positionMs),
  })
}

const shownPositionMs = (model: Model): number =>
  Scrub.match(model.scrub, {
    Idle: () => model.positionMs,
    Dragging: ({ positionMs }) => positionMs,
    Seeking: ({ positionMs }) => positionMs,
  })

// NOTE: The root owns the audio element's lifecycle callbacks and informs the
// player through these, rather than constructing player Messages itself.
export const informAudioAcquired = (model: Model): UpdateReturn => ({
  model: modifyFields(model, { audio: () => AudioState.Ready() }),
})

export const informAudioReleased = (model: Model): UpdateReturn => ({
  model: modifyFields(model, { audio: () => AudioState.Starting() }),
})

export const informAudioFailed = (
  model: Model,
  reason: string,
): UpdateReturn => ({
  model: modifyFields(model, {
    audio: () => AudioState.Unavailable({ reason }),
  }),
})

// Back to the start of the song, or to the one before when it has only just
// begun: what ⏮ does on every player.
const previous = (model: Model): UpdateReturn =>
  model.positionMs > RESTART_THRESHOLD_MS || model.index === 0
    ? {
        model: modifyFields(model, {
          positionMs: () => 0,
          scrub: () => Scrub.Seeking({ positionMs: 0 }),
        }),
        commands: [Seek({ positionMs: 0 })],
      }
    : startTrackAt(model, model.index - 1)

const seekTo = (model: Model, positionMs: number): UpdateReturn => ({
  model: modifyFields(model, {
    positionMs: () => positionMs,
    scrub: () => Scrub.Seeking({ positionMs }),
  }),
  commands: [Seek({ positionMs })],
})

// Whether ⏸ is what the fan would reach for: sound is coming out, or is on
// its way.
const isPlayingOrAboutTo = (model: Model): boolean =>
  model.playback._tag === 'Playing' ||
  model.playback._tag === 'Buffering' ||
  model.playback._tag === 'Loading'

// NOTE: The seek bar's own arrow-key step is a thousandth of the song (see
// SEEK_SCALE), a fifth of a second of a three-minute one. The keys move by
// what a listener expects instead; dragging keeps the fine scale.
const SEEK_KEY_MS = 5000
const SEEK_PAGE_MS = 30_000

const seekKeyDelta = (key: string): Option.Option<number> =>
  key === 'ArrowRight' || key === 'ArrowUp'
    ? Option.some(SEEK_KEY_MS)
    : key === 'ArrowLeft' || key === 'ArrowDown'
      ? Option.some(-SEEK_KEY_MS)
      : key === 'PageUp'
        ? Option.some(SEEK_PAGE_MS)
        : key === 'PageDown'
          ? Option.some(-SEEK_PAGE_MS)
          : Option.none()

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedTogglePlay: () =>
      Playback.match<UpdateReturn>(model.playback, {
        Playing: () => ({ model, commands: [Pause()] }),
        Buffering: () => ({ model, commands: [Pause()] }),
        Loading: () => ({ model, commands: [Pause()] }),
        Paused: () => ({
          model: modifyFields(model, { playback: () => Playback.Loading() }),
          commands: [Resume()],
        }),
        Stopped: () => startTrackAt(model, model.index),
        Failed: () => startTrackAt(model, model.index),
      }),

    ClickedNext: () =>
      hasNext(model) ? startTrackAt(model, model.index + 1) : { model },

    ClickedPrevious: () => previous(model),

    ClickedClose: () => ({
      model: modifyFields(model, {
        queue: () => [],
        index: () => 0,
        playback: () => Playback.Stopped(),
        positionMs: () => 0,
        durationMs: () => 0,
        scrub: () => Scrub.Idle(),
      }),
      commands: [StopAudio()],
    }),

    ClickedTrack: ({ index }) => startTrackAt(model, index),

    ChangedSeekPosition: ({ value }) =>
      model.durationMs > 0
        ? {
            model: modifyFields(model, {
              scrub: () =>
                Scrub.Dragging({ positionMs: seekValueToMs(model, value) }),
            }),
          }
        : { model },

    CommittedSeekPosition: ({ value }) => {
      if (model.durationMs <= 0) {
        return { model: modifyFields(model, { scrub: () => Scrub.Idle() }) }
      }
      const positionMs = seekValueToMs(model, value)
      return {
        model: modifyFields(model, {
          positionMs: () => positionMs,
          scrub: () => Scrub.Seeking({ positionMs }),
        }),
        commands: [Seek({ positionMs })],
      }
    },

    AudioReportedTime: ({ positionMs, maybeDurationMs }) => ({
      model: modifyFields(model, {
        positionMs: () => positionMs,
        durationMs: () =>
          reportedDurationMs(model, positionMs, maybeDurationMs),
      }),
    }),

    AudioSeeked: () => ({
      model: modifyFields(model, {
        scrub: () =>
          model.scrub._tag === 'Seeking' ? Scrub.Idle() : model.scrub,
      }),
    }),

    // NOTE: The output's reports can arrive after the player has moved on
    // (the Android player answers from another thread). A song that reports
    // playing after Close mustn't bring the player back with nothing in it.
    AudioStartedPlaying: () =>
      model.playback._tag === 'Stopped'
        ? { model }
        : {
            model: modifyFields(model, { playback: () => Playback.Playing() }),
          },

    // NOTE: Only a song that was playing: one still loading is already shown
    // as loading, and a paused one that waits is still paused.
    AudioStartedWaiting: () =>
      model.playback._tag === 'Playing'
        ? {
            model: modifyFields(model, {
              playback: () => Playback.Buffering(),
            }),
          }
        : { model },

    AudioPaused: () =>
      model.playback._tag === 'Stopped'
        ? { model }
        : {
            model: modifyFields(model, { playback: () => Playback.Paused() }),
          },

    // NOTE: A song ends only after it has played. An end that arrives while
    // one is still loading is the song before, finishing just as the fan
    // tapped Next: moving on again would skip the song they asked for.
    AudioEnded: () =>
      model.playback._tag === 'Loading' || model.playback._tag === 'Stopped'
        ? { model }
        : hasNext(model)
          ? startTrackAt(model, model.index + 1)
          : {
              model: modifyFields(model, {
                playback: () => Playback.Stopped(),
                positionMs: () => 0,
                scrub: () => Scrub.Idle(),
              }),
            },

    AudioFailed: () =>
      Array.isReadonlyArrayEmpty(model.queue)
        ? { model }
        : {
            model: modifyFields(model, {
              playback: () =>
                Playback.Failed({
                  reason:
                    'This song could not be played. The artist’s site may be offline.',
                }),
              scrub: () => Scrub.Idle(),
            }),
          },

    RemoteRequestedPlay: () =>
      Playback.match<UpdateReturn>(model.playback, {
        Playing: () => ({ model }),
        Buffering: () => ({ model }),
        Loading: () => ({ model }),
        Paused: () => ({
          model: modifyFields(model, { playback: () => Playback.Loading() }),
          commands: [Resume()],
        }),
        Stopped: () => startTrackAt(model, model.index),
        Failed: () => startTrackAt(model, model.index),
      }),

    RemoteRequestedPause: () =>
      isPlayingOrAboutTo(model) ? { model, commands: [Pause()] } : { model },

    RemoteRequestedNext: () =>
      hasNext(model) ? startTrackAt(model, model.index + 1) : { model },

    RemoteRequestedPrevious: () => previous(model),

    RemoteRequestedSeek: ({ positionMs }) =>
      seekTo(
        model,
        Number.clamp(positionMs, {
          minimum: 0,
          maximum: Math.max(model.durationMs, positionMs),
        }),
      ),

    PressedSeekKey: ({ deltaMs }) =>
      model.durationMs > 0
        ? seekTo(
            model,
            Number.clamp(shownPositionMs(model) + deltaMs, {
              minimum: 0,
              maximum: model.durationMs,
            }),
          )
        : { model },

    FailedPlay: ({ reason }) => ({
      model: modifyFields(model, {
        playback: () => Playback.Failed({ reason }),
      }),
    }),

    CompletedLoadTrack: () => ({ model }),
    CompletedResume: () => ({ model }),
    CompletedPause: () => ({ model }),
    CompletedSeek: () => ({ model }),
    CompletedStopAudio: () => ({ model }),
  })

// MANAGED RESOURCE

export const audioResource = {
  resource: AudioOutput,
  acquire: () =>
    Effect.sync(() =>
      hasNativeAudio() ? makeNativeOutput() : makeWebOutput(),
    ),
  release: (output: AudioOutput) => Effect.sync(() => output.stop()),
}

// SUBSCRIPTION

const toMessage = (event: AudioEvent): Message =>
  Match.valueTags(event, {
    Time: ({ positionMs, durationMs }) =>
      Message.AudioReportedTime({
        positionMs,
        maybeDurationMs:
          durationMs > 0 ? Option.some(durationMs) : Option.none(),
      }),
    Seeked: () => Message.AudioSeeked(),
    Playing: () => Message.AudioStartedPlaying(),
    Waiting: () => Message.AudioStartedWaiting(),
    Paused: () => Message.AudioPaused(),
    Ended: () => Message.AudioEnded(),
    Failed: () => Message.AudioFailed(),
    RemotePlay: () => Message.RemoteRequestedPlay(),
    RemotePause: () => Message.RemoteRequestedPause(),
    RemoteNext: () => Message.RemoteRequestedNext(),
    RemotePrevious: () => Message.RemoteRequestedPrevious(),
    RemoteSeek: ({ positionMs }) => Message.RemoteRequestedSeek({ positionMs }),
  })

export const streamAudioEvents = (output: AudioOutput) =>
  Stream.callback<Message>(queue =>
    Effect.acquireRelease(
      Effect.sync(() =>
        output.listen(event => Queue.offerUnsafe(queue, toMessage(event))),
      ),
      unlisten => Effect.sync(unlisten),
    ).pipe(Effect.flatMap(() => Effect.never)),
  )

// VIEW

const transportKey = (
  label: string,
  glyph: string,
  message: Message,
  isDisabled: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  h.button(
    [
      h.Type('button'),
      h.Class('key size-11 px-0 text-base'),
      h.AriaLabel(label),
      h.Disabled(isDisabled),
      h.OnClick(message),
    ],
    [glyph],
  )

const progressRatio = (model: Model): number =>
  model.durationMs > 0
    ? Math.min(1, Math.max(0, shownPositionMs(model) / model.durationMs))
    : 0

const statusLine = (model: Model, track: Track): string =>
  Playback.match(model.playback, {
    Failed: ({ reason }) => reason,
    Loading: () => `${track.detail}${DOT}loading`,
    Stopped: () => track.detail,
    Playing: () => track.detail,
    Buffering: () => `${track.detail}${DOT}buffering`,
    Paused: () => track.detail,
  })

export const view = Submodel.defineView<Model, Message>((model, h): Html =>
  Option.match(currentTrack(model), {
    onNone: () => h.empty,
    onSome: track => {
      const isPlaying = isPlayingOrAboutTo(model)
      return h.section(
        [
          h.AriaLabel('Player'),
          h.Class(
            'fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2',
          ),
        ],
        [
          h.div(
            [h.Class('panel mx-auto max-w-3xl px-2.5 pt-2.5 pb-1')],
            [
              h.div(
                [h.Class('flex items-center gap-2 sm:gap-3')],
                [
                  h.div(
                    [h.Class('flex shrink-0 gap-1.5')],
                    [
                      transportKey(
                        'Previous',
                        '⏮',
                        Message.ClickedPrevious(),
                        false,
                        h,
                      ),
                      h.button(
                        [
                          h.Type('button'),
                          h.Class('key key-signal size-11 px-0 text-base'),
                          h.AriaLabel(isPlaying ? 'Pause' : 'Play'),
                          h.OnClick(Message.ClickedTogglePlay()),
                        ],
                        [isPlaying ? '❚❚' : '▶'],
                      ),
                      transportKey(
                        'Next',
                        '⏭',
                        Message.ClickedNext(),
                        !hasNext(model),
                        h,
                      ),
                    ],
                  ),
                  h.div(
                    [h.Class('deck min-w-0 flex-1 px-3 py-1.5')],
                    [
                      h.p(
                        [h.Class('truncate text-sm text-deck-ink')],
                        [track.title],
                      ),
                      // A failure is its own element, so it is announced
                      // when it appears, and it wraps: the reason is the
                      // only place the fan learns what went wrong.
                      model.playback._tag === 'Failed'
                        ? h.keyed('p')(
                            'failure',
                            [
                              h.Role('alert'),
                              h.Class(
                                'text-[10px] uppercase tracking-widest text-signal',
                              ),
                            ],
                            [statusLine(model, track)],
                          )
                        : h.keyed('p')(
                            'status',
                            [
                              h.Class(
                                'truncate text-[10px] uppercase tracking-widest text-signal',
                              ),
                            ],
                            dotted(statusLine(model, track), h),
                          ),
                    ],
                  ),
                  h.button(
                    [
                      h.Type('button'),
                      h.Class('key size-11 shrink-0 px-0'),
                      h.AriaLabel('Close player'),
                      h.OnClick(Message.ClickedClose()),
                    ],
                    ['✕'],
                  ),
                ],
              ),
              h.div(
                [h.Class('flex items-center gap-3 px-1')],
                [
                  h.span(
                    [
                      h.Class(
                        'w-10 shrink-0 font-mono text-[11px] text-ink-soft',
                      ),
                    ],
                    [formatDuration(shownPositionMs(model))],
                  ),
                  h.input([
                    h.Type('range'),
                    h.AriaLabel('Seek'),
                    h.AriaValuetext(
                      `${formatDuration(shownPositionMs(model))} of ${formatDuration(model.durationMs)}`,
                    ),
                    h.Min('0'),
                    h.Max(`${SEEK_SCALE}`),
                    h.Step('1'),
                    h.Value(`${Math.round(progressRatio(model) * SEEK_SCALE)}`),
                    h.Disabled(model.durationMs <= 0),
                    h.Style({ '--progress': `${progressRatio(model) * 100}%` }),
                    h.OnInput(value => Message.ChangedSeekPosition({ value })),
                    h.OnKeyDownPreventDefault(key =>
                      Option.map(seekKeyDelta(key), deltaMs =>
                        Message.PressedSeekKey({ deltaMs }),
                      ),
                    ),
                    h.OnChange(value =>
                      Message.CommittedSeekPosition({ value }),
                    ),
                    h.Class('scrubber min-w-0 flex-1'),
                  ]),
                  h.span(
                    [
                      h.Class(
                        'w-10 shrink-0 text-right font-mono text-[11px] text-ink-soft',
                      ),
                    ],
                    [formatDuration(model.durationMs)],
                  ),
                ],
              ),
            ],
          ),
        ],
      )
    },
  }),
)
