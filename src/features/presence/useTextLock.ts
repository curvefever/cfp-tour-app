import { useState } from 'react';
import { flushSync } from 'react-dom';
import { fieldOfControl } from './presence.shared';
import { useEditorsOf } from './PresenceProvider';

/**
 * Shuts the box of a long text while another admin is in it, so that neither writes over the other's text:
 * `lockedBy` names them, unless this admin is in the box already or pressed "Edit anyway", which opens it, puts
 * the cursor in it and counts until they leave it. `onFocus` and `onBlur` go on the box.
 */
export function useTextLock(controlId: string) {
  const editors = useEditorsOf(fieldOfControl(controlId));
  const [inside, setInside] = useState(false);
  const [overridden, setOverridden] = useState(false);
  return {
    lockedBy: inside || overridden ? undefined : editors,
    onFocus: () => setInside(true),
    onBlur: () => {
      setInside(false);
      setOverridden(false);
    },
    editAnyway: () => {
      // The box has to be open before the cursor can go into it.
      flushSync(() => setOverridden(true));
      document.getElementById(controlId)?.focus();
    },
  };
}

export type TextLock = ReturnType<typeof useTextLock>;
