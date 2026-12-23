import { Fragment, type ReactNode } from 'react';
import { setRoundScore } from '../../domain/tournament/score-edits';
import { unneededGames } from '../../domain/tournament/match-format';
import { scoreKey } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { CommitScoreInput, ScoreInput, cn } from '../../components/ui';
import { useLostBoxReport, useScoreWriter } from './ScoreDraftContext';
import { scoreRoomField } from '../presence/presence.shared';
import { handOversOfPath } from '../sync/score-seats';
import type { RowLayoutClasses } from './game-columns';
import { DefenderShield } from '../tournament/components/DefenderShield';
import { MEMBER_SEPARATOR, NO_BREAK_SPACE } from '../tournament/components/member-line';
import { isDesignatedDefender, teamMemberParts } from './team-member-line';

/** A score box in a room row: compact, numbers right-aligned, a comfortable touch height on the phone. */
export const compactScoreClass = 'h-8 w-16 shrink-0 px-2 text-right text-[15px] font-bold max-[700px]:h-11';

export function TeamMembers({
  state,
  name,
  roundIndex,
  seat,
  markSeat,
}: {
  state: TournamentState;
  name: string;
  roundIndex: number;
  /** Where the team sits, once its room is complete: each member's own score then follows the name. */
  seat?: { room: number; position: number };
  /** Where the team sits, whether or not its room is complete: a member of a team with one score marked absent by hand shows after the name. */
  markSeat?: { room: number; position: number };
}) {
  const parts = teamMemberParts(state, name, roundIndex, seat ?? null, markSeat ?? seat ?? null);
  if (!parts.length) return null;
  return (
    <span className='block wrap-break-word text-sm text-muted'>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? MEMBER_SEPARATOR : null}
          {part.name}
          {part.defender ? (
            <>
              {NO_BREAK_SPACE}
              <DefenderShield />
            </>
          ) : null}
          {part.after}
        </Fragment>
      ))}
    </span>
  );
}

/** A member's name above their score box, with the shield after the designated defender's (Save your Buddy). */
export function MemberLabel({
  state,
  name,
  roundIndex,
  memberIndex,
  memberName,
  className,
}: {
  state: TournamentState;
  name: string;
  roundIndex: number;
  memberIndex: number;
  memberName: string;
  className?: string;
}) {
  return (
    <span className={className}>
      {memberName}
      {isDesignatedDefender(state, name, roundIndex, memberIndex) ? (
        <>
          {' '}
          <DefenderShield />
        </>
      ) : null}
    </span>
  );
}

export function BracketScoreInput({
  state,
  scoreKey,
  roundIndex,
  room,
  className = cn(compactScoreClass, 'ml-auto'),
  disabled,
  label,
  title,
}: {
  state: TournamentState;
  scoreKey: string;
  roundIndex: number;
  room: number;
  className?: string;
  /** The game is not needed (a Best-of match already decided): the box is off. */
  disabled?: boolean;
  /** The box's accessible name, where its row's text does not name it ("Player 12, G3"). */
  label?: string;
  /** What hovering the box says ("Not needed"). */
  title?: string;
}) {
  const writeState = useScoreWriter();
  const reportLost = useLostBoxReport();
  const withScore = (current: TournamentState, value: string) =>
    setRoundScore(current, scoreKey, value, roundIndex, room);
  return (
    <CommitScoreInput
      // A new holder of the seat gets an empty box of their own: what was being typed is told as not saved.
      key={handOversOfPath(state, `scores/${scoreKey}`)}
      aria-label={label}
      className={className}
      disabled={disabled}
      title={title}
      min='0'
      step={1}
      value={String(state.scores[scoreKey] ?? '')}
      data-key={scoreKey}
      data-presence-field={scoreRoomField(roundIndex, room)}
      onCommit={(value) => writeState((current) => withScore(current, value))}
      onDiscard={(draft) => reportLost?.(state, withScore(state, draft))}
    />
  );
}

export function TeamScoreFields({ children }: { children: ReactNode }) {
  return (
    <div className='mt-1.5 flex flex-wrap items-center gap-2 [&>label]:flex [&>label]:items-center [&>label]:gap-1.5 [&>label]:text-[13px] [&>label]:text-muted'>
      {children}
    </div>
  );
}

/**
 * One box per game of a room of several games, in the cells of a row (the unit's, or one member's when `member` is a slot:
 * the key carries it): every game has its box, so Tab never shifts while scores are typed, and a game a decided Best-of
 * room will not play is switched off. `vacant` is a member slot nobody fills: its boxes are off.
 */
export function GameBoxes({
  state,
  roundIndex,
  room,
  position,
  member,
  name,
  vacant = false,
  classes,
}: {
  state: TournamentState;
  roundIndex: number;
  room: number;
  position: number;
  member?: number;
  /** Who the boxes are for, in their accessible names: the unit, or the member's name. */
  name: string;
  vacant?: boolean;
  classes: RowLayoutClasses;
}) {
  const games = state.rounds[roundIndex]?.numGames ?? 1;
  const notNeeded = unneededGames(state, roundIndex, room);
  return (
    <div className={classes.cells}>
      {Array.from({ length: games }, (_, index) => {
        const game = index + 1;
        const label = `${name}, G${game}`;
        const key = scoreKey(roundIndex, room, position, game, member ?? null);
        if (vacant) {
          return <ScoreInput aria-label={label} className={classes.box} disabled key={key} placeholder='—' />;
        }
        const off = notNeeded.includes(game);
        return (
          <BracketScoreInput
            className={classes.box}
            disabled={off}
            key={key}
            label={label}
            room={room}
            roundIndex={roundIndex}
            scoreKey={key}
            state={state}
            title={off ? 'Not needed' : undefined}
          />
        );
      })}
    </div>
  );
}
