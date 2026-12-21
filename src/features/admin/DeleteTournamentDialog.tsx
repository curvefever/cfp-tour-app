import { Button, Modal, ModalActions } from '../../components/ui';
import { useCloseOnBack } from '../../components/ui/useCloseOnBack';

/**
 * The question before a tournament is deleted. Mounted only while it is open: Back closes it like Cancel, and both
 * wait while the deletion is being sent.
 */
export function DeleteTournamentDialog({
  title,
  working,
  onDelete,
  onCancel,
}: {
  title: string;
  working: boolean;
  onDelete: () => void;
  onCancel: () => void;
}) {
  useCloseOnBack(() => {
    if (!working) onCancel();
  });
  return (
    <Modal titleId='delete-tournament-title' title='Delete tournament'>
      <p>
        Delete &ldquo;{title.trim() || 'Unnamed Tournament'}&rdquo; for good? Its scores, Setup and
        screenshots are removed and cannot be brought back.
      </p>
      <ModalActions>
        <Button variant='danger' disabled={working} onClick={onDelete}>
          Delete
        </Button>
        <Button disabled={working} onClick={onCancel}>
          Cancel
        </Button>
      </ModalActions>
    </Modal>
  );
}
