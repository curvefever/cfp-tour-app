import { useRef, useState, type ReactNode } from 'react';
import { cn } from '../../components/ui';
import { useCloseOnOutsideClick } from '../../components/ui/useCloseOnOutsideClick';
import { roundNoteRows } from '../../domain/tournament/round-notes';
import { imageFiles } from '../info/clipboard-images';
import { FullSizeImage } from '../info/FullSizeImage';
import { shrinkImageFile } from '../info/image-shrink';
import { ScreenshotThumb } from '../info/ScreenshotThumb';
import { notePicturesOf, picturesInUse } from '../tournaments/note-pictures.shared';
import {
  deleteNotePicture,
  reuseNotePicture,
  uploadNotePicture,
} from '../tournaments/note-pictures.server-fns';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { errorText, NO_IMAGE_MESSAGE } from './image-upload';
import { notePictureChoices } from './note-picture-choices';
import { NotePicturePicker } from './NotePicturePicker';

const smallButton =
  'flex size-6.5 max-[700px]:size-11 cursor-pointer items-center justify-center rounded-sm border border-input-border bg-transparent p-0 text-sm text-muted hover:text-foreground focus-within:outline-2 focus-within:outline-primary disabled:cursor-not-allowed disabled:opacity-50';

const addTile =
  'flex h-8.5 w-13 items-center justify-center rounded-sm border border-dashed border-cfp-text-dim bg-transparent p-0 text-xs font-bold text-muted focus-within:outline-2 focus-within:outline-primary max-[700px]:h-11 max-[700px]:w-17';

/**
 * The picture of one settings box (a round's or a game's): a dashed "+ Image" tile while empty; a thumbnail that opens
 * full size, a replace button and a remove button beside it once filled. "+ Image" and replace take a file, or first
 * offer the tournament's other pictures when it has any; Ctrl+V on the control uploads either way. The server
 * functions do the work; the new picture arrives with the tournament.
 */
export function NotePictureControl({
  caption,
  imageId,
  onError,
  roundName,
  slot,
  title,
}: {
  /** What the full-size view shows under the picture: the box's text. */
  caption?: ReactNode;
  imageId: string | undefined;
  onError: (message: string) => void;
  roundName: string;
  slot: string;
  /** "Round 1 · Game 1": names the box for assistive technology and the full-size view. */
  title: string;
}) {
  const { state, readOnly } = useTournamentApp();
  const [busy, setBusy] = useState(false);
  const [openSrc, setOpenSrc] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const control = useRef<HTMLDivElement>(null);
  const pickerButton = useRef<HTMLButtonElement>(null);
  useCloseOnOutsideClick(control, picking, () => setPicking(false));
  const tournamentId = state.tournamentId;
  if (!tournamentId) return null;
  const id = tournamentId;
  const disabled = busy || readOnly;
  const others = picturesInUse(notePicturesOf(state.info?.notePictures)).filter(
    (use) => use.imageId !== imageId,
  );
  // Closed for good, not only hidden: it must not come back when there is something to pick again.
  if (picking && (disabled || others.length === 0)) setPicking(false);

  async function run(action: () => Promise<unknown>) {
    setPicking(false);
    onError('');
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      onError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  function upload(file: File | undefined) {
    if (!file) return;
    void run(async () =>
      uploadNotePicture({
        data: { tournamentId: id, roundName, slot, dataUrl: await shrinkImageFile(file) },
      }),
    );
  }

  function reuse(pictureId: string) {
    void run(() => reuseNotePicture({ data: { tournamentId: id, roundName, slot, imageId: pictureId } }));
  }

  function remove() {
    void run(() => deleteNotePicture({ data: { tournamentId: id, roundName, slot } }));
  }

  function closePickerToButton() {
    setPicking(false);
    pickerButton.current?.focus();
  }

  const fileInput = (label: string) => (
    <input
      accept='image/*'
      aria-label={label}
      className='sr-only'
      disabled={disabled}
      onChange={(event) => {
        upload(event.target.files?.[0]);
        event.target.value = '';
      }}
      type='file'
    />
  );

  /** "+ Image" or ↻: a button for the picker when there is a picture to pick, else a file choice. */
  const chooser = (text: string, label: string, className: string, hint: string) =>
    others.length > 0 ? (
      <button
        aria-expanded={picking}
        aria-haspopup='dialog'
        aria-label={label}
        className={className}
        disabled={disabled}
        onClick={() => setPicking((open) => !open)}
        ref={pickerButton}
        title={hint}
        type='button'
      >
        {text}
      </button>
    ) : (
      <label className={className} title={hint}>
        {text}
        {fileInput(label)}
      </label>
    );

  return (
    <div
      className='flex shrink-0 items-center gap-1.5'
      onPaste={(event) => {
        if (disabled) return;
        event.preventDefault();
        const image = imageFiles([...event.clipboardData.files])[0];
        if (image) upload(image);
        else onError(NO_IMAGE_MESSAGE);
      }}
      ref={control}
    >
      {imageId ? (
        <>
          <ScreenshotThumb
            alt={`Picture of ${title}`}
            className='h-8.5 w-13 rounded-sm border-input-border max-[700px]:h-11 max-[700px]:w-17'
            imageId={imageId}
            onOpen={(src) => {
              setPicking(false);
              setOpenSrc(src);
            }}
            tournamentId={id}
          />
          {chooser(
            '↻',
            `Replace the picture of ${title}`,
            cn(smallButton, disabled && 'cursor-not-allowed opacity-50'),
            'Replace the picture (or press Ctrl+V here)',
          )}
          <button
            aria-label={`Remove the picture of ${title}`}
            className={cn(smallButton, 'text-cfp-danger-text')}
            disabled={disabled}
            onClick={remove}
            title='Remove the picture'
            type='button'
          >
            ✕
          </button>
        </>
      ) : (
        chooser(
          busy ? '…' : '+ Image',
          `Add a picture to ${title}`,
          cn(addTile, disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:text-foreground'),
          'Add a picture (or press Ctrl+V here)',
        )
      )}
      {picking ? (
        <NotePicturePicker
          choices={notePictureChoices(roundNoteRows(state, state.info), others)}
          onEscape={closePickerToButton}
          onPick={reuse}
          tournamentId={id}
          upload={fileInput(`Upload a new one for ${title}`)}
        />
      ) : null}
      {openSrc ? (
        <FullSizeImage caption={caption} onClose={() => setOpenSrc(null)} src={openSrc} title={title} />
      ) : null}
    </div>
  );
}
