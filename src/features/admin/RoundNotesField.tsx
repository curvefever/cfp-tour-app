import { useState } from 'react';
import {
  gameNoteRowLabel,
  infoWithGameNote,
  infoWithRoundNote,
  roundNoteRowLabel,
  roundNoteRows,
  type GameNoteRow,
  type RoundNoteRow,
} from '../../domain/tournament/round-notes';
import { createDefaultInfo } from '../../domain/tournament/state-defaults';
import type { TournamentInfo } from '../../domain/tournament/types';
import { Alert } from '../../components/ui';
import { RoundNoteLines } from '../bracket/RoundSettingsBand';
import { EditAnywayButton } from '../presence/EditAnywayButton';
import { EditingTag } from '../presence/EditingTag';
import { fieldOfControl, ROUND_NOTE_CONTROL_PREFIX } from '../presence/presence.shared';
import { useTextLock } from '../presence/useTextLock';
import { MAX_NOTE_PICTURES, notePictureCount, notePicturesOf } from '../tournaments/note-pictures.shared';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { NotePictureControl } from './NotePictureControl';
import { NoteTextarea } from './NoteTextarea';

const HELP =
  "Shown under each round's title on the Bracket. **bold** works; a new line starts a new line. A round of several games has a box per game; a picture opens full size when clicked and can be used in several boxes.";

/** A settings box: its text, saved when the box is left, and its picture. Who else is in it, and a failed picture change, show under the box. */
function NoteBox({
  id,
  note,
  onSave,
  picture,
  roundName,
  slot,
  title,
}: {
  id: string;
  note: string;
  onSave: (text: string) => void;
  picture: string | undefined;
  roundName: string;
  slot: string;
  title: string;
}) {
  const [error, setError] = useState('');
  const { readOnly } = useTournamentApp();
  const lock = useTextLock(id, readOnly);
  // `relative`: the picture picker opens against the whole box.
  return (
    <div className='relative min-w-0 flex-1'>
      <div className='flex flex-wrap items-start gap-1.5'>
        <NoteTextarea
          className='min-w-30 flex-1 px-2 py-1.5 placeholder:text-xs placeholder:leading-[22px]'
          id={id}
          lock={lock}
          note={note}
          onSave={onSave}
        />
        <NotePictureControl
          caption={note ? <RoundNoteLines note={note} /> : undefined}
          imageId={picture}
          onError={setError}
          roundName={roundName}
          slot={slot}
          title={title}
        />
      </div>
      <div className='flex flex-wrap items-center gap-2 not-empty:mt-1'>
        <EditingTag className='ml-0' field={fieldOfControl(id) ?? ''} />
        {readOnly ? null : <EditAnywayButton lock={lock} />}
      </div>
      {error ? (
        <Alert className='mt-1' tone='danger'>
          {error}
        </Alert>
      ) : null}
    </div>
  );
}

function GameNoteRowFields({ game, id, row }: { game: GameNoteRow; id: string; row: RoundNoteRow }) {
  const { updateState } = useTournamentApp();
  function save(text: string) {
    updateState((current) => ({
      ...current,
      info: infoWithGameNote(current.info ?? createDefaultInfo(), row.name, game.key, text),
    }));
  }
  return (
    <div className='flex items-start gap-1.5'>
      <label className='w-16 shrink-0 pt-1.75 text-[13px] leading-5 text-muted wrap-break-word' htmlFor={id}>
        {gameNoteRowLabel(game)}
      </label>
      <NoteBox
        id={id}
        note={game.note}
        onSave={save}
        picture={game.picture}
        roundName={row.name}
        slot={game.key}
        title={`${row.shown ?? row.name} · ${game.label}`}
      />
    </div>
  );
}

/** One round's card: its line (label, note box, picture), then a line per game of a round that plays several. */
function RoundNoteRowFields({ row, id }: { row: RoundNoteRow; id: string }) {
  const { updateState } = useTournamentApp();
  function save(text: string) {
    updateState((current) => ({
      ...current,
      info: infoWithRoundNote(current.info ?? createDefaultInfo(), row.name, text),
    }));
  }
  return (
    <div className='flex min-w-0 flex-col gap-1.5 rounded border border-surface-hover bg-surface-low p-1.5'>
      <div className='flex items-start gap-1.5'>
        <label className='w-16 shrink-0 pt-1.75 text-sm leading-5 font-bold wrap-break-word' htmlFor={id}>
          {roundNoteRowLabel(row)}
        </label>
        <NoteBox
          id={id}
          note={row.note}
          onSave={save}
          picture={row.picture}
          roundName={row.name}
          slot='round'
          title={row.shown ?? row.name}
        />
      </div>
      {row.games.map((game) => (
        <GameNoteRowFields game={game} id={`${id}-${game.key}`} key={game.key} row={row} />
      ))}
    </div>
  );
}

function picturesUsed(info: TournamentInfo | undefined): number {
  return notePictureCount(notePicturesOf(info?.notePictures));
}

/**
 * The settings of every round of the generated schedule, one compact one-line card each, with a line per game inside the card of a round of
 * several games; who else is in a box shows under it.
 */
export function RoundNotesField() {
  const { state } = useTournamentApp();
  const rows = roundNoteRows(state, state.info);
  return (
    <div className='flex flex-col gap-2.5'>
      <div>
        <div className='text-sm font-bold'>Round settings</div>
        <p className='mt-1 text-[13px] text-muted'>{HELP}</p>
      </div>
      {rows.length > 0 ? (
        <>
          <div className='grid grid-cols-[repeat(auto-fill,minmax(min(328px,100%),1fr))] items-start gap-2.5'>
            {rows.map((row, index) => (
              <RoundNoteRowFields id={`${ROUND_NOTE_CONTROL_PREFIX}${index}`} key={row.name} row={row} />
            ))}
          </div>
          <p className='text-xs text-muted'>
            {picturesUsed(state.info)} of {MAX_NOTE_PICTURES} settings pictures used
          </p>
        </>
      ) : (
        <p className='text-[13px] text-muted'>Generate the schedule to add each round's settings.</p>
      )}
    </div>
  );
}
