import { createPortal } from 'react-dom';
import { Button, Modal, ModalActions } from '../../components/ui';
import { useCloseOnBack } from '../../components/ui/useCloseOnBack';
import { useCloseOnEscape } from '../../components/ui/useCloseOnEscape';
import { SchedulePicture } from './SchedulePicture';
import type { SchedulePictureModel } from './schedule-picture-types';
import { useSchedulePictureWidth } from './useSchedulePictureWidth';

/**
 * The schedule picture in a window over the page, as wide as the picture and at most 95% of the page. The picture is
 * drawn to fit the width the window can give it (a bracket too long continues on a second line), so the frame
 * scrolls down only. Escape, Back and Close close it; the picture is drawn once the window opens, and a right-click or a
 * long press on it copies it.
 */
export function SchedulePreviewWindow({
  model,
  onClose,
}: {
  model: SchedulePictureModel;
  onClose: () => void;
}) {
  useCloseOnEscape(onClose);
  useCloseOnBack(onClose);
  const available = useSchedulePictureWidth();
  // Drawn into the page's body, like the full-size picture: a sticky header around the card never covers or clips it.
  return createPortal(
    <Modal className='w-fit max-w-[95vw] max-[700px]:p-3' title='Schedule' titleId='schedule-preview-title'>
      <SchedulePicture available={available} model={model} />
      <ModalActions>
        <Button onClick={onClose}>Close</Button>
      </ModalActions>
    </Modal>,
    document.body,
  );
}
