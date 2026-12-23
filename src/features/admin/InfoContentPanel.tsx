import { useEffect, useRef, useState } from 'react';
import { createDefaultInfo } from '../../domain/tournament/state-defaults';
import { Alert, SectionPanel, Textarea } from '../../components/ui';
import { EditAnywayButton } from '../presence/EditAnywayButton';
import { PresenceField } from '../presence/PresenceField';
import { useTextLock } from '../presence/useTextLock';
import { imageFiles, readClipboardImages } from '../info/clipboard-images';
import { shrinkImageFile } from '../info/image-shrink';
import { ScreenshotThumb } from '../info/ScreenshotThumb';
import { MAX_SCREENSHOTS } from '../tournaments/screenshots.shared';
import { deleteScreenshot, uploadScreenshot } from '../tournaments/screenshots.server-fns';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { CLIPBOARD_REFUSED_MESSAGE, errorText, NO_IMAGE_MESSAGE } from './image-upload';
import { RoundNotesField } from './RoundNotesField';

const FORMATTING_HINT =
  'A blank line starts a paragraph, "- " a list, **bold** for bold, [text](https://address) for a link. Saved when you leave the box.';

/** The rules text, typed here and saved when the box is left, so what comes back from the database never cuts into it. */
export function RulesTextField() {
  const { state, updateState, readOnly } = useTournamentApp();
  const stored = state.info?.rulesText ?? '';
  const [draft, setDraft] = useState(stored);
  const focused = useRef(false);
  const lock = useTextLock('info-rules-text');
  useEffect(() => {
    if (!focused.current) setDraft(stored);
  }, [stored]);
  function save() {
    focused.current = false;
    if (draft === stored) return;
    updateState((current) => ({
      ...current,
      info: { ...(current.info ?? createDefaultInfo()), rulesText: draft },
    }));
  }
  return (
    <PresenceField
      className='mb-0'
      label='Rules for this tournament'
      labelAction={readOnly || !lock.lockedBy ? null : <EditAnywayButton lock={lock} />}
      htmlFor='info-rules-text'
    >
      <Textarea
        className='text-sm leading-normal'
        id='info-rules-text'
        disabled={readOnly || Boolean(lock.lockedBy)}
        value={draft}
        placeholder='Specific rules, shown on the Info tab…'
        onChange={(event) => setDraft(event.target.value)}
        onFocus={() => {
          focused.current = true;
          lock.onFocus();
        }}
        onBlur={() => {
          lock.onBlur();
          save();
        }}
      />
      <p className='mt-1.5 text-[13px] text-muted'>{FORMATTING_HINT}</p>
    </PresenceField>
  );
}

export function ScreenshotsControl() {
  const { state, readOnly } = useTournamentApp();
  const tournamentId = state.tournamentId;
  const imageIds = state.info?.screenshots ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!tournamentId) return null;
  const id = tournamentId;
  const room = MAX_SCREENSHOTS - imageIds.length;

  async function upload(files: File[]) {
    setError('');
    setBusy(true);
    try {
      for (const file of files.slice(0, Math.max(room, 0))) {
        await uploadScreenshot({ data: { tournamentId: id, dataUrl: await shrinkImageFile(file) } });
      }
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  function pasteImages(files: File[]) {
    const images = imageFiles(files);
    if (images.length) void upload(images);
    else setError(NO_IMAGE_MESSAGE);
  }

  async function pasteFromButton() {
    setError('');
    const files = await readClipboardImages(navigator.clipboard).catch(() => null);
    if (files) pasteImages(files);
    else setError(CLIPBOARD_REFUSED_MESSAGE);
  }

  async function remove(imageId: string) {
    if (!window.confirm('Delete this screenshot?')) return;
    setError('');
    setBusy(true);
    try {
      await deleteScreenshot({ data: { tournamentId: id, imageId } });
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className='flex flex-col gap-2'>
      <div className='text-sm font-bold'>
        Information{' '}
        <span className='font-normal text-muted'>
          {imageIds.length} of {MAX_SCREENSHOTS}
        </span>
      </div>
      <div
        className='flex flex-wrap gap-2.5'
        onPaste={(event) => {
          if (busy || readOnly || room <= 0) return;
          event.preventDefault();
          pasteImages([...event.clipboardData.files]);
        }}
      >
        {imageIds.map((imageId) => (
          <div className='relative' key={imageId}>
            <ScreenshotThumb
              className='h-22.5 w-37.5 rounded-sm border border-input-border'
              imageId={imageId}
              tournamentId={id}
            />
            <button
              aria-label='Delete screenshot'
              className='group absolute top-1 right-1 flex size-6.5 cursor-pointer items-center justify-center text-sm text-cfp-danger-text disabled:cursor-not-allowed disabled:opacity-50 max-[700px]:top-0 max-[700px]:right-0 max-[700px]:size-11 max-[700px]:items-start max-[700px]:justify-end max-[700px]:p-1'
              disabled={busy || readOnly}
              onClick={() => void remove(imageId)}
              type='button'
            >
              <span className='flex size-6.5 items-center justify-center rounded-sm bg-background/85 group-hover:bg-background'>
                ✕
              </span>
            </button>
          </div>
        ))}
        {room > 0 ? (
          <label
            className={`flex h-22.5 w-37.5 items-center justify-center rounded-sm border border-dashed border-cfp-text-dim text-sm font-bold text-muted ${busy || readOnly ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:text-foreground'} focus-within:outline-2 focus-within:outline-primary`}
            htmlFor='info-screenshot-file'
          >
            + Upload
            <input
              id='info-screenshot-file'
              accept='image/*'
              className='sr-only'
              disabled={busy || readOnly}
              multiple
              onChange={(event) => {
                void upload([...(event.target.files ?? [])]);
                event.target.value = '';
              }}
              type='file'
            />
          </label>
        ) : null}
        {room > 0 ? (
          <button
            className='flex h-22.5 w-37.5 cursor-pointer items-center justify-center rounded-sm border border-dashed border-cfp-text-dim text-sm font-bold text-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50'
            disabled={busy || readOnly}
            onClick={() => void pasteFromButton()}
            title='Paste a copied screenshot (or press Ctrl+V here)'
            type='button'
          >
            + Paste
          </button>
        ) : null}
      </div>
      {room > 0 ? null : (
        <p className='text-xs text-muted'>The limit is reached: delete one to add another.</p>
      )}
      {busy ? <p className='text-xs text-muted'>Working…</p> : null}
      {error ? <Alert tone='danger'>{error}</Alert> : null}
    </div>
  );
}

/** What visitors read on the Info tab besides the date: the specific rules and the lobby screenshots. */
export function InfoContentPanel() {
  return (
    <SectionPanel title='INFO FOR VISITORS'>
      <RulesTextField />
      <RoundNotesField />
      <ScreenshotsControl />
    </SectionPanel>
  );
}
