import { useCallback, useEffect, useState } from 'react';
import type { GivenUpReport } from '../sync/live-sync';
import { addSections, notSavedSections, type NotSavedSection } from './not-saved-text';

/** What the notice lists as not saved, report after report, until dismissed or another tournament is loaded. */
export function useNotSaved(tournamentId: string | null) {
  const [notSaved, setNotSaved] = useState<NotSavedSection[]>([]);
  useEffect(() => setNotSaved([]), [tournamentId]);
  const addReport = useCallback((report: GivenUpReport) => {
    setNotSaved((shown) => addSections(shown, notSavedSections(report)));
  }, []);
  const dismissNotSaved = useCallback(() => setNotSaved([]), []);
  return { notSaved, addReport, dismissNotSaved };
}
