import { useEffect, useRef, useState } from 'react';

/**
 * The text of a box that is saved when it is left. What comes back from the database never cuts into it while this
 * admin is in it, and a box left as it was entered saves nothing, so it cannot write over a newer text.
 */
export function useDraftText(stored: string) {
  const [draft, setDraft] = useState(stored);
  /** What the box held when this admin entered it; null while they are not in it. */
  const entered = useRef<string | null>(null);
  useEffect(() => {
    if (entered.current === null) setDraft(stored);
  }, [stored]);
  return {
    draft,
    setDraft,
    enter: () => {
      // Still set: the box was shut under the cursor and never left, so what it started from stands. Taking the
      // typed text as the start would make leaving it count as unchanged, and drop the text.
      entered.current ??= draft;
    },
    /** The text to save as the box is left; null when it was not changed there, and the stored text shows again. */
    leave: (): string | null => {
      const unchanged = draft === entered.current;
      entered.current = null;
      if (!unchanged) return draft;
      setDraft(stored);
      return null;
    },
  };
}
