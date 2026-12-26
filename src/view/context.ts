// What most views need from the root Model, worked out once per render.

import { Array, Option } from 'effect'

import { loadedSite } from '../derive'
import { type Model } from '../model'
import { type Track } from '../player'
import { type Collected, type Shelf, shelfOf } from '../shared/shelf'
import { Tape, parseRef } from '../shared/tapeRef'
import { findAlbum } from '../site'

export interface ViewContext {
  readonly shelf: Shelf
  readonly isPlayerActive: boolean
  readonly maybeCurrentTrack: Option.Option<Track>
  readonly isPlaying: boolean
}

export const viewContext = (model: Model): ViewContext => ({
  shelf: shelfOf(model.ops),
  isPlayerActive: Array.isReadonlyArrayNonEmpty(model.player.queue),
  maybeCurrentTrack: Array.get(model.player.queue, model.player.index),
  isPlaying:
    model.player.playback._tag === 'Playing' ||
    model.player.playback._tag === 'Loading',
})

export const tapeTitle = (tape: Collected): string =>
  tape.title === '' ? 'Untitled' : tape.title

export const isSongPlaying = (
  model: Model,
  origin: string,
  songId: string,
): boolean => {
  const { maybeCurrentTrack, isPlaying } = viewContext(model)
  return (
    isPlaying &&
    Option.exists(
      maybeCurrentTrack,
      track => track.origin === origin && track.songId === songId,
    )
  )
}

export const isTapePlaying = (model: Model, ref: string): boolean => {
  const { maybeCurrentTrack, isPlaying } = viewContext(model)
  if (!isPlaying) {
    return false
  }
  return Option.exists(
    Option.all({ tape: parseRef(ref), track: maybeCurrentTrack }),
    ({ tape, track }) =>
      Tape.match(tape, {
        Song: ({ origin, songId }) =>
          track.origin === origin && track.songId === songId,
        Evolution: ({ origin, songId }) =>
          track.origin === origin && track.songId === songId,
        Album: ({ origin, albumId }) =>
          track.origin === origin &&
          Option.exists(
            Option.flatMap(loadedSite(model.sites, origin), site =>
              findAlbum(site, albumId),
            ),
            album =>
              Array.some(album.tracks, ({ songId }) => songId === track.songId),
          ),
        Mix: () => false,
      }),
  )
}
