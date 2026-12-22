import { useEffect } from 'react';
import type { TournamentState } from '../../domain/tournament/types';
import { trimScreenshotCache } from '../info/screenshot-cache';
import { notePicturesOf, picturesInUse } from '../tournaments/note-pictures.shared';

/**
 * A browser keeps the cached pictures of the tournament it has open: when another one arrives, the images of every
 * other are dropped. Once per tournament, not on its updates, and not while nothing is loaded.
 */
export function useTrimPictureCache({ tournamentId, lifecycle, info }: TournamentState): void {
  // The id is there before anything has been read; the lifecycle arrives with the tournament itself, and its pictures.
  const arrivedId = lifecycle ? tournamentId : null;
  useEffect(() => {
    if (!arrivedId) return;
    const settingsPictures = picturesInUse(notePicturesOf(info?.notePictures)).map(({ imageId }) => imageId);
    trimScreenshotCache(window.localStorage, [...(info?.screenshots ?? []), ...settingsPictures]);
  }, [arrivedId]); // eslint-disable-line react-hooks/exhaustive-deps -- only when another tournament arrives
}
