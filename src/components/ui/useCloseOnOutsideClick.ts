import { useEffect, type RefObject } from 'react';

/** Calls `onClose` when the mouse is pressed outside `container`'s element, for as long as `open`. */
export function useCloseOnOutsideClick(
  container: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
): void {
  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!container.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => document.removeEventListener('mousedown', closeOnOutsideClick);
  }, [container, open, onClose]);
}
