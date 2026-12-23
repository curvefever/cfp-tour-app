import { Button } from '../../components/ui';
import type { TextLock } from './useTextLock';

/** Beside "Alex is editing", while the box of a long text is shut; nothing otherwise. */
export function EditAnywayButton({ lock }: { lock: TextLock }) {
  if (!lock.lockedBy) return null;
  return (
    <Button onClick={lock.editAnyway} size='sm' variant='secondary'>
      Edit anyway
    </Button>
  );
}
