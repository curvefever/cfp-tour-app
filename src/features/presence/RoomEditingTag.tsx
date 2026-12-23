import { editingText } from './presence.shared';

/** In a room's header: who else is typing in it, by name only; a long name is cut with an ellipsis. */
export function RoomEditingTag({ names }: { names: string[] }) {
  const text = editingText(names);
  // Its own dark ground: the see-through one of `EditingTag` cannot be read on the blue header.
  return (
    <span
      aria-label={text}
      className='max-w-40 min-w-0 truncate rounded-full bg-background px-2 py-0.5 text-xs leading-4 font-bold tracking-normal text-cfp-editing-text normal-case'
      role='note'
      title={text}
    >
      {names.join(', ')}
    </span>
  );
}
