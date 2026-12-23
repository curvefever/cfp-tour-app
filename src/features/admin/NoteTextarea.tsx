import { useLayoutEffect, useRef } from 'react';
import { cn, Textarea } from '../../components/ui';
import type { TextLock } from '../presence/useTextLock';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { useDraftText } from './useDraftText';

/** The most characters a settings note holds, a round's or a game's. */
const MAX_NOTE_LENGTH = 160;

/** Sizes a textarea to its content, so a longer note grows the box instead of scrolling inside it. */
function useAutoGrow(value: string) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
  }, [value]);
  return box;
}

/** One settings note: a one-line box that grows with the text. It is saved when the box is left if it was changed there, like the rules text, and shut while another admin is in it. */
export function NoteTextarea({
  className,
  id,
  lock,
  note,
  onSave,
}: {
  className?: string;
  id: string;
  /** Who else is in this box (`useTextLock`). */
  lock: TextLock;
  /** The stored text. */
  note: string;
  onSave: (text: string) => void;
}) {
  const { readOnly } = useTournamentApp();
  const text = useDraftText(note);
  const box = useAutoGrow(text.draft);
  function save() {
    const typed = text.leave();
    if (typed !== null && typed.trim() !== note) onSave(typed);
  }
  return (
    <Textarea
      className={cn('min-h-8.5 resize-none overflow-hidden py-1 text-sm leading-5', className)}
      disabled={readOnly || Boolean(lock.lockedBy)}
      id={id}
      maxLength={MAX_NOTE_LENGTH}
      onBlur={() => {
        lock.onBlur();
        save();
      }}
      onChange={(event) => text.setDraft(event.target.value)}
      onFocus={() => {
        text.enter();
        lock.onFocus();
      }}
      placeholder='No specific settings'
      ref={box}
      rows={1}
      value={text.draft}
    />
  );
}
