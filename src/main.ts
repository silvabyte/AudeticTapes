import { Duration, Effect, Option, Schema, Stream } from 'effect'
import { ManagedResource, Subscription } from 'foldkit'

import { openedUrls } from './appLinks'
import { isNativeShell } from './appOrigin'
import { deviceStoreResource } from './deviceStore'
import { Message } from './message'
import { type Model } from './model'
import * as Player from './player'

export { Message } from './message'
export { Model } from './model'
export { init, update } from './update'
export { view } from './view/layout'

// MANAGED RESOURCE

export const managedResources = ManagedResource.make<Model, Message>()(
  entry => ({
    audio: entry(Schema.Option(Schema.Null), {
      ...Player.audioResource,
      modelToMaybeRequirements: () => Option.some(null),
      onAcquired: () => Message.AcquiredAudio(),
      onReleased: () => Message.ReleasedAudio(),
      onAcquireError: error =>
        Message.FailedAcquireAudio({ reason: String(error) }),
    }),
    deviceStore: entry(Schema.Option(Schema.Null), {
      ...deviceStoreResource,
      modelToMaybeRequirements: () => Option.some(null),
      onAcquired: () => Message.AcquiredDeviceStore(),
      onReleased: () => Message.ReleasedDeviceStore(),
      onAcquireError: error =>
        Message.FailedAcquireDeviceStore({ reason: String(error) }),
    }),
  }),
)

// SUBSCRIPTION

// A Locker syncs on its own every few minutes, whenever the app comes back to
// the foreground and whenever the network returns.
const SYNC_EVERY = Duration.minutes(3)

const syncTicks = Stream.mergeAll(
  [
    Stream.tick(SYNC_EVERY).pipe(Stream.drop(1)),
    Stream.fromEventListener(document, 'visibilitychange').pipe(
      Stream.filter(() => document.visibilityState === 'visible'),
    ),
    Stream.fromEventListener(window, 'online'),
  ],
  { concurrency: 'unbounded' },
)

export const subscriptions = Subscription.make<
  Model,
  Message,
  Player.AudioOutputService
>()(entry => ({
  audioEvents: entry(
    { isAudioReady: Schema.Boolean },
    {
      modelToDependencies: model => ({
        isAudioReady: model.player.audio._tag === 'Ready',
      }),
      dependenciesToStream: ({ isAudioReady }) =>
        Stream.when(
          Stream.unwrap(
            Player.AudioOutput.get.pipe(
              Effect.map(Player.streamAudioEvents),
              Effect.orElseSucceed(() => Stream.empty),
            ),
          ),
          Effect.sync(() => isAudioReady),
        ).pipe(Stream.map(message => Message.GotPlayerMessage({ message }))),
    },
  ),
  appLinks: entry(
    { isNative: Schema.Boolean },
    {
      modelToDependencies: () => ({ isNative: isNativeShell }),
      dependenciesToStream: ({ isNative }) =>
        Stream.when(
          openedUrls,
          Effect.sync(() => isNative),
        ).pipe(Stream.map(href => Message.OpenedAppLink({ href }))),
    },
  ),
  lockerSync: entry(
    { isLinked: Schema.Boolean },
    {
      modelToDependencies: model => ({
        isLinked: model.locker._tag === 'Linked',
      }),
      dependenciesToStream: ({ isLinked }) =>
        Stream.when(
          syncTicks,
          Effect.sync(() => isLinked),
        ).pipe(Stream.map(() => Message.TickedSync())),
    },
  ),
}))
