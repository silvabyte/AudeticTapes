// What the pages read from the root Model, and what most views work out
// from it.

import { Array, Option } from 'effect'

import { loadedSite } from '../derive'
import { type Model } from '../model'
import { type Model as PlayerModel, type Track } from '../player'
import { type Collected, type Op, type Shelf, shelfOf } from '../shared/shelf'
import { Tape, parseRef } from '../shared/tapeRef'
import { findAlbum } from '../site'

export interface ViewContext {
  readonly shelf: Shelf
  readonly isPlayerActive: boolean
  readonly maybeCurrentTrack: Option.Option<Track>
  readonly isPlaying: boolean
}

// The parts of the Model a page is drawn from. It leaves out what changes
// several times a second while a song plays (the player's position), so the
// page is only redrawn when one of these changes (see `view` in layout.ts).
export type PageModel = Pick<
  Model,
  | 'page'
  | 'ops'
  | 'isStorageDurable'
  | 'locker'
  | 'sites'
  | 'cards'
  | 'downloads'
> &
  Readonly<{ player: Pick<PlayerModel, 'queue' | 'index' | 'playback'> }>

// Folding the op log is the costly part of a render, and rows ask for the
// shelf one by one. The log is replaced, never changed in place, so a fold
// stands for as long as the model holds the same log.
const folds = new WeakMap<ReadonlyArray<Op>, Shelf>()

const shelfOfOps = (ops: ReadonlyArray<Op>): Shelf => {
  const known = folds.get(ops)
  if (known !== undefined) {
    return known
  }
  const shelf = shelfOf(ops)
  folds.set(ops, shelf)
  return shelf
}

export const viewContext = (
  model: Pick<PageModel, 'ops' | 'player'>,
): ViewContext => ({
  shelf: shelfOfOps(model.ops),
  isPlayerActive: Array.isReadonlyArrayNonEmpty(model.player.queue),
  maybeCurrentTrack: Array.get(model.player.queue, model.player.index),
  isPlaying:
    model.player.playback._tag === 'Playing' ||
    model.player.playback._tag === 'Buffering' ||
    model.player.playback._tag === 'Loading',
})

export const tapeTitle = (tape: Collected): string =>
  tape.title === '' ? 'Untitled' : tape.title

export const isSongPlaying = (
  model: PageModel,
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

export const isTapePlaying = (model: PageModel, ref: string): boolean => {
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
