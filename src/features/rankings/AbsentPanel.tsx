import { useState } from 'react';
import { markOneScoreTeamMemberAbsent } from '../../domain/tournament/absences';
import { answerAbsence, unmarkOneScoreTeamMemberAbsent } from '../../domain/tournament/absence-answers';
import { swapWindowOpen } from '../../domain/tournament/unit-swaps';
import { findUnit } from '../../domain/tournament/roster';
import type { TournamentState } from '../../domain/tournament/types';
import { Badge, Button, Select } from '../../components/ui';
import { useTournamentApp } from '../tournament/TournamentProvider';
import {
  type AbsentMatchRow,
  absentMatchRows,
  streakText,
  oneScoreTeamMarkChoices,
  oneScoreTeamMarkRows,
} from './absent-panel';
import { removePlayer, removeTeamUnit } from './RankingsRoster';
import { UnitSwapBox } from './UnitSwapBox';
import { ToolIconButton, ToolPanel, ToolRow } from './ToolPanel';

type App = ReturnType<typeof useTournamentApp>;

/** The swap and remove buttons of an absent unit still on the roster; the swap is closed once eliminations start. */
function UnitTools({
  app,
  onSwap,
  row,
  state,
}: {
  app: App;
  onSwap: () => void;
  row: AbsentMatchRow;
  state: TournamentState;
}) {
  const unit = findUnit(state.players, row.unit);
  if (unit === undefined) return null;
  const team = typeof unit === 'object' ? unit : undefined;
  const swapsOpen = swapWindowOpen(state);
  return (
    <>
      <ToolIconButton
        disabled={!swapsOpen}
        glyph='⇄'
        label={`Swap ${row.label}`}
        onClick={onSwap}
        title={swapsOpen ? 'Swap' : 'Swaps closed — eliminations have started'}
      />
      <ToolIconButton
        danger
        glyph='✕'
        label={`Remove ${row.label}`}
        onClick={() => (team ? removeTeamUnit(state, team, app) : removePlayer(state, row.unit, app))}
        title='Remove'
      />
    </>
  );
}

function MatchRow({ app, row, state }: { app: App; row: AbsentMatchRow; state: TournamentState }) {
  const [swapping, setSwapping] = useState(false);
  const streak = row.latest ? streakText(row.streak) : '';
  const unit = findUnit(state.players, row.unit);
  return (
    <>
      <ToolRow
        controls={
          <>
            {row.canMarkPlayed ? (
              <ToolIconButton
                glyph='↺'
                label={`Mark ${row.label} as played`}
                onClick={() => app.updateState((current) => answerAbsence(current, row.keys, 'played'))}
                title='Mark as played'
              />
            ) : null}
            {row.latest ? (
              <UnitTools app={app} onSwap={() => setSwapping((open) => !open)} row={row} state={state} />
            ) : null}
          </>
        }
      >
        {row.label}
        <span className='font-normal text-muted'>
          {' '}
          · {row.where}
          {streak ? ` · ${streak}` : ''}
        </span>
      </ToolRow>
      {swapping && unit !== undefined ? (
        <div className='border-b border-surface-hover px-4.5 py-2'>
          <UnitSwapBox onClose={() => setSwapping(false)} state={state} unit={unit} />
        </div>
      ) : null}
    </>
  );
}

/** "＋ Mark a member absent": pick a team of the column in play, then one of its members (One score per team only; display only). */
function MarkMemberPicker({ app, state }: { app: App; state: TournamentState }) {
  const [open, setOpen] = useState(false);
  const [seat, setSeat] = useState('');
  const [member, setMember] = useState('');
  const choices = oneScoreTeamMarkChoices(state);
  if (!choices.length) return null;
  const chosen = choices.find((choice) => `${choice.roundIndex}:${choice.room}:${choice.position}` === seat);
  const mark = () => {
    if (!chosen || member === '') return;
    app.updateState((current) =>
      markOneScoreTeamMemberAbsent(current, chosen.roundIndex, chosen.room, chosen.position, Number(member)),
    );
    setMember('');
  };
  return (
    <ToolRow
      wrap={!open}
      controls={
        <Button onClick={() => setOpen((shown) => !shown)} size='sm'>
          {open ? 'Close' : '＋ Mark a member absent'}
        </Button>
      }
    >
      {open ? (
        <span className='flex flex-wrap items-center gap-2 font-normal'>
          <Select
            aria-label='Team of the member to mark absent'
            className='py-1 text-sm'
            onChange={(event) => {
              setSeat(event.target.value);
              setMember('');
            }}
            value={seat}
          >
            <option value=''>Team…</option>
            {choices.map((choice) => (
              <option
                key={`${choice.roundIndex}:${choice.room}:${choice.position}`}
                value={`${choice.roundIndex}:${choice.room}:${choice.position}`}
              >
                {choice.teamLabel}
              </option>
            ))}
          </Select>
          <Select
            aria-label='Member to mark absent'
            className='py-1 text-sm'
            disabled={!chosen}
            onChange={(event) => setMember(event.target.value)}
            value={member}
          >
            <option value=''>Member…</option>
            {chosen?.members
              .filter((entry) => !entry.marked)
              .map((entry) => (
                <option key={entry.memberIndex} value={entry.memberIndex}>
                  {entry.name}
                </option>
              ))}
          </Select>
          <Button disabled={!chosen || member === ''} onClick={mark} size='sm' variant='warning'>
            Mark absent
          </Button>
        </span>
      ) : (
        "One score per team: you can mark a member absent by hand. The mark shows on the team's line and doesn't change the score."
      )}
    </ToolRow>
  );
}

/**
 * Admins only, in the organiser tools: the units absent in a match (with ↺ Mark as played while the round is in
 * play, and the unit's swap and remove), the units absent from the start (removed before ever playing), and in
 * One score per team the members marked absent by hand.
 */
export function AbsentPanel({ state }: { state: TournamentState }) {
  const app = useTournamentApp();
  const matches = absentMatchRows(state);
  const marks = oneScoreTeamMarkRows(state);
  const fromStart = state.withdrawnUnits.filter((unit) => !unit.playedAnyMatch);
  const picker = state.started ? oneScoreTeamMarkChoices(state).length > 0 : false;
  if (!matches.length && !marks.length && !fromStart.length && !picker) return null;
  return (
    <ToolPanel title='Absent'>
      {matches.map((row) => (
        <MatchRow app={app} key={row.id} row={row} state={state} />
      ))}
      {marks.map((row) => (
        <ToolRow
          controls={
            <ToolIconButton
              glyph='↺'
              label={`Take back the absent mark of ${row.label}`}
              onClick={() =>
                app.updateState((current) =>
                  unmarkOneScoreTeamMemberAbsent(
                    current,
                    row.roundIndex,
                    row.room,
                    row.position,
                    row.memberIndex,
                  ),
                )
              }
              title='Take back'
            />
          }
          key={`mark-${row.id}`}
        >
          {row.label}
          <span className='font-normal text-muted'> · {row.where} · marked absent by hand</span>
        </ToolRow>
      ))}
      {fromStart.map((unit) => (
        <ToolRow controls={<Badge>Absent</Badge>} key={`absent-${unit.name}`}>
          {unit.label}
        </ToolRow>
      ))}
      {picker ? <MarkMemberPicker app={app} state={state} /> : null}
    </ToolPanel>
  );
}
