import type { ReactNode } from 'react';
import { unitDisplay } from '../../domain/tournament/roster';
import { unneededGames } from '../../domain/tournament/match-format';
import { scoreKey, scoredMemberSlots } from '../../domain/tournament/scoring';
import type { TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { Badge, ScoreInput, cn } from '../../components/ui';
import { LuckyStar } from '../tournament/components/LuckyStar';
import { ResultStripe } from '../tournament/components/ResultStripe';
import type { RoomRowUnit } from '../../domain/tournament/room-rows';
import { type RowResult, roomRowClass, rowSurfaceClasses } from '../tournament/components/result-row';
import { ManualMarker } from './RowMarks';
import { SeatSwapName } from './SeatSwap';
import {
  BracketScoreInput,
  MemberLabel,
  NotNeededNote,
  TeamMembers,
  TeamScoreFields,
  UnitScoreFields,
  compactScoreClass,
} from './ScoreFields';
import { GameCells } from './GameScores';
import { resultColumnClass, stickyEndClass, stickyLeadClass } from './game-columns';
import { PointsCell } from './PointsCell';
import type { GameColumn } from '../../domain/tournament/game-columns';
import { roomGameScores, unitScoreSummary, winsBox, winsSoFar } from './room-row-inputs';
import { ordinal } from '../../lib/ordinal';

const markClassName = 'ml-0.5 px-1.5 py-px text-[0.6rem]';

/**
 * How a row's stripe sits: fixed beside a score input, or growing with the text. The margin leaves the usual 18 px
 * beside one 20 px line, or beside a team name and its member line (20 + 2 + 20 px); wrapped lines lengthen it.
 */
type StripeFit = 'fixed' | 'line' | 'member-line';

const STRIPE_MARGIN: Record<Exclude<StripeFit, 'fixed'>, string> = { line: 'my-px', 'member-line': 'my-3' };

/** A place as the row slot shows it: "2", or "=2" when shared. */
function placeLabel(place: number, shared: boolean): string {
  return shared ? `=${place}` : String(place);
}

/** One row of a room card: place, result stripe, name with its marks, and the score (or the score inputs). */
function RowLine({
  children,
  place,
  result,
  stripe = 'line',
  cells,
  end,
}: {
  children: ReactNode;
  place: string | null;
  result: RowResult;
  stripe?: StripeFit;
  /** The game cells of a row with game columns, after the place, the stripe and the name, which stay put while the cells scroll. */
  cells?: ReactNode;
  /** The result and the points of a row with game columns: they stay put on the right. */
  end?: ReactNode;
}) {
  const lead = (
    <>
      <span className='w-4.5 shrink-0 text-[13px] font-bold text-muted'>{place}</span>
      <ResultStripe
        className={stripe === 'fixed' ? undefined : STRIPE_MARGIN[stripe]}
        compact
        result={result}
        stretch={stripe !== 'fixed'}
      />
      {children}
    </>
  );
  if (cells === undefined) return <div className='flex items-center gap-2'>{lead}</div>;
  return (
    <div className='flex items-center gap-2 bg-inherit'>
      <div className={cn('flex min-w-0 items-center gap-2', stickyLeadClass)}>{lead}</div>
      {cells}
      <span className={cn('flex items-center gap-2', stickyEndClass)}>{end}</span>
    </div>
  );
}

/** The name, then the marks that follow it (lucky star, set-by-organiser hand, tie-break marks). */
function NameWithMarks({
  children,
  manual,
  pendingTie,
  resolvedTie,
  star,
  placeMark,
  absentSince,
  trailing,
}: {
  children: ReactNode;
  /** After the marks: the button of the unit's points by hand. */
  trailing?: ReactNode;
  manual: boolean;
  pendingTie: boolean;
  resolvedTie: boolean;
  star: 'lucky' | 'candidate' | null;
  /** The final place a ranking room gives this unit ("17th"), as Rankings numbers it. */
  placeMark?: string;
  /** The round the unit was last absent from, when it is still expected missing from this one ("ABS?"). */
  absentSince?: string;
}) {
  const absentTitle = absentSince === undefined ? undefined : `Absent in ${absentSince} and not back yet`;
  return (
    <span className='flex min-w-0 items-center gap-1.5'>
      <span className='min-w-0 wrap-break-word text-[15px] font-semibold'>{children}</span>
      {placeMark ? <span className='shrink-0 text-xs font-bold text-muted'>{placeMark}</span> : null}
      {star ? <LuckyStar candidate={star === 'candidate'} /> : null}
      {manual ? <ManualMarker /> : null}
      {absentSince !== undefined ? (
        <Badge aria-label={absentTitle} className={markClassName} title={absentTitle} tone='danger'>
          ABS?
        </Badge>
      ) : null}
      {resolvedTie ? (
        <Badge className={markClassName} tone='warning'>
          ⚖ TB
        </Badge>
      ) : null}
      {pendingTie ? (
        <Badge className={markClassName} tone='danger'>
          ⚠ TB?
        </Badge>
      ) : null}
      {trailing}
    </span>
  );
}

/** A lone unit of a room: no opponent, so no score and no result; its points show once the round has begun, as a bye's do. */
export function LoneUnitRow({
  followed,
  name,
  note = 'No opponent — treated as a bye, no score needed',
  handReason,
  points,
  resultCode,
  state,
  widePoints = false,
}: {
  followed: boolean;
  /** Why the organiser set the unit's points by hand, when they did. */
  handReason?: string;
  name: string;
  /** What the row says about the missing opponent. */
  note?: string;
  /** What the unit earned: undefined when the round shows no points column, null before it has earned them. */
  points?: number | null;
  /** Match-result scoring: the result code beside the points ("TW"). */
  resultCode?: string;
  state: TournamentState;
  widePoints?: boolean;
}) {
  const label = unitDisplay(state, name).label;
  return (
    <div className={cn(roomRowClass, rowSurfaceClasses(0, followed))}>
      <RowLine place={null} result=''>
        <span className='flex min-w-0 flex-1 items-center gap-2'>
          <span className='flex min-w-0 flex-1 flex-col'>
            <span className='wrap-break-word text-[15px] font-semibold'>{label}</span>
            <span className='text-sm text-muted'>{note}</span>
          </span>
          {points === undefined ? null : (
            <PointsCell
              handReason={handReason}
              points={points}
              resultCode={resultCode}
              subject={label}
              wide={widePoints}
            />
          )}
        </span>
      </RowLine>
    </div>
  );
}

export interface RoomRowProps {
  state: TournamentState;
  roundIndex: number;
  room: number;
  /** The unit this row draws: its seat, name, score, place and whether it was absent. */
  row: RoomRowUnit;
  /** The row's place in the room's order (0-based), for the alternating ground. */
  index: number;
  /** The name of the round the unit was last absent from while it is still expected missing here: the row shows "ABS?". */
  absentSince?: string;
  result: RowResult;
  star: 'lucky' | 'candidate' | null;
  /** The room is complete: places, scores and tie marks show. */
  showResults: boolean;
  rowsEditable: boolean;
  followed: boolean;
  manual: boolean;
  pendingTie: boolean;
  resolvedTie: boolean;
  /** A pooling room of a counted round shows what each place earned: undefined without the column, null until earned. */
  points?: number | null;
  /** Match-result scoring: the result of each game ("W · TL"), shown beside the points. */
  resultCode?: string;
  /** Why the organiser set this unit's points by hand: the points then carry a ✎ with it. */
  handReason?: string;
  /** The button that opens the unit's points by hand (an admin, on a row that can take them). */
  handButton?: ReactNode;
  /** The match is void for this unit (its opponent was absent): the points column says so instead of showing points. */
  voided?: boolean;
  /** The points column is wide enough for result codes. */
  widePoints?: boolean;
  /** The team behind a team row, to label its member inputs. */
  team: TournamentTeam | undefined;
  teamSize: number;
  /** The team size of a team format that scores members, while the row is editable (undefined: one input per team, or none). */
  inputsPerTeam: number | undefined;
  games: number;
  /** Whether the row shows each game's score in columns (not while its boxes show them, nor in a single-game room). */
  gameColumns: boolean;
  /** The columns of the row's room when `gameColumns`: a game each, then the games not played in one. */
  columns: GameColumn[];
  /** The final place of a unit of a ranking room, as Rankings numbers it; absent elsewhere and until Rankings has it. */
  finalPlace?: number;
}

/** The score inputs of an editable team row that scores every member (Sum of members): one per member (and per game), then the total. */
function MemberInputs({ props, slots }: { props: RoomRowProps; slots: number[] }) {
  const { state, roundIndex, room, team, games } = props;
  const { name, position } = props.row;
  const notNeeded = unneededGames(state, roundIndex, room);
  const summary = unitScoreSummary(state, roundIndex, room, position);
  return (
    <TeamScoreFields>
      {slots.map((memberIndex) => {
        const member = team?.members?.[memberIndex];
        if (!member) {
          return <ScoreInput key={memberIndex} className={compactScoreClass} disabled placeholder='—' />;
        }
        const label = (
          <MemberLabel
            memberIndex={memberIndex}
            memberName={member.name}
            name={name}
            roundIndex={roundIndex}
            state={state}
          />
        );
        if (games <= 1) {
          const key = scoreKey(roundIndex, room, position, null, memberIndex);
          return (
            <label key={key}>
              {label}
              <BracketScoreInput state={state} scoreKey={key} roundIndex={roundIndex} room={room} />
            </label>
          );
        }
        return (
          <label key={memberIndex}>
            {label}
            {Array.from({ length: games }, (_, gameIndex) => {
              const key = scoreKey(roundIndex, room, position, gameIndex + 1, memberIndex);
              return (
                <BracketScoreInput
                  className={compactScoreClass}
                  key={key}
                  room={room}
                  roundIndex={roundIndex}
                  scoreKey={key}
                  state={state}
                  disabled={notNeeded.includes(gameIndex + 1)}
                />
              );
            })}
          </label>
        );
      })}
      {games > 1 ? (
        <span className='text-sm font-bold text-foreground'>
          {summary.label} {summary.value}
        </span>
      ) : null}
      <NotNeededNote games={notNeeded} />
    </TeamScoreFields>
  );
}

export function RoomRow(props: RoomRowProps) {
  const { state, roundIndex, room, index, result, star, showResults, rowsEditable } = props;
  const { name, position, score, absent, place, shared: sharedPlace } = props.row;
  const { followed, manual, pendingTie, resolvedTie, teamSize, inputsPerTeam, team } = props;
  const { games, gameColumns, columns } = props;
  const unit = teamSize ? unitDisplay(state, name) : null;
  const label = unit?.label ?? name;
  const pointsColumn = props.points !== undefined;
  const gameScores = gameColumns && !absent ? roomGameScores(state, roundIndex, room, position) : null;
  // The result sits in a fixed-width column when a points column or the game columns need to line up with their header.
  const resultWidth = pointsColumn || gameColumns ? resultColumnClass(pointsColumn) : undefined;
  // A Best-of match in progress shows the games won so far, in a lighter weight than a result.
  const playedSoFar = winsSoFar(state, roundIndex, room, position);
  // An uneven-wins room shows "1/2" (won over needed) from the start, whatever the room's result is.
  const unevenWins = winsBox(state, roundIndex, room, position);
  const scoreText = absent ? (
    <span
      className={cn(
        'ml-auto flex shrink-0 items-center justify-end text-[13px] font-bold text-muted',
        resultWidth,
      )}
    >
      ABS
    </span>
  ) : unevenWins ? (
    <span
      className={cn('ml-auto flex shrink-0 items-center justify-end text-[15px] font-extrabold', resultWidth)}
      title={unevenWins.title}
    >
      {unevenWins.text}
    </span>
  ) : showResults ? (
    <span
      className={cn('ml-auto flex shrink-0 items-center justify-end text-[15px] font-extrabold', resultWidth)}
    >
      {score}
    </span>
  ) : playedSoFar !== null && !rowsEditable ? (
    <span
      className={cn(
        'ml-auto flex shrink-0 items-center justify-end text-[15px] font-bold text-muted',
        resultWidth,
      )}
      title='Games won so far'
    >
      {playedSoFar}
    </span>
  ) : resultWidth ? (
    <span className={cn('ml-auto shrink-0', resultWidth)} />
  ) : null;
  // A single-game, non-team row takes its one input right in the line; every other editable row gets its inputs below.
  const inlineInput = rowsEditable && !teamSize && games <= 1;
  // The member line shows for a team with members, unless a box for each of them takes its place. Save your Buddy
  // has one box, the defender's, entered like One score per team's: the members stay on the line.
  const slots = inputsPerTeam ? scoredMemberSlots(state, name, roundIndex, inputsPerTeam) : [];
  const everyMemberHasBox = Boolean(inputsPerTeam) && slots.length === inputsPerTeam;
  const defenderSlot = slots.length > 0 && !everyMemberHasBox ? slots[0] : undefined;
  const memberLine = Boolean(unit?.members?.length) && !everyMemberHasBox;
  const nameBlock = (
    <span className={cn('flex min-w-0 flex-col gap-0.5', gameColumns ? 'max-w-full grow' : 'flex-1')}>
      <NameWithMarks
        absentSince={props.absentSince}
        manual={manual}
        pendingTie={pendingTie}
        resolvedTie={showResults && resolvedTie}
        star={star}
        placeMark={showResults && props.finalPlace !== undefined ? ordinal(props.finalPlace) : undefined}
        trailing={props.handButton}
      >
        <SeatSwapName roundIndex={roundIndex} unit={name}>
          {label}
        </SeatSwapName>
      </NameWithMarks>
      {memberLine ? (
        // The member line wraps within the name's width, so it never pushes the scores down.
        <span className='w-0 min-w-full'>
          <TeamMembers
            name={name}
            roundIndex={roundIndex}
            seat={showResults ? { room, position } : undefined}
            markSeat={{ room, position }}
            state={state}
          />
        </span>
      ) : null}
    </span>
  );
  const resultCells = (
    <>
      {inlineInput ? (
        <UnitScoreFields games={1} position={position} room={room} roundIndex={roundIndex} state={state} />
      ) : (
        scoreText
      )}
      {pointsColumn ? (
        <PointsCell
          handReason={props.handReason}
          points={props.points}
          resultCode={props.resultCode}
          subject={label}
          voided={props.voided}
          wide={props.widePoints === true}
        />
      ) : null}
    </>
  );
  const rowProps = {
    place: showResults && place !== null ? placeLabel(place, sharedPlace) : null,
    result,
    stripe: inlineInput ? 'fixed' : memberLine ? 'member-line' : 'line',
  } as const;
  return (
    <div className={cn(roomRowClass, rowSurfaceClasses(index, followed))}>
      {gameColumns ? (
        // Game columns beside the name: the name and the result keep their place while the games scroll.
        <RowLine {...rowProps} cells={<GameCells columns={columns} scores={gameScores} />} end={resultCells}>
          {nameBlock}
        </RowLine>
      ) : (
        <RowLine {...rowProps}>
          <span className='flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5'>
            {nameBlock}
            <span className='ml-auto flex shrink-0 items-center gap-2'>{resultCells}</span>
          </span>
        </RowLine>
      )}
      {everyMemberHasBox ? <MemberInputs props={props} slots={slots} /> : null}
      {rowsEditable && !inlineInput && !everyMemberHasBox ? (
        <div className='mt-1 flex'>
          {defenderSlot !== undefined && !team?.members?.[defenderSlot] ? (
            <ScoreInput className={cn(compactScoreClass, 'ml-auto')} disabled placeholder='—' />
          ) : (
            <UnitScoreFields
              games={games}
              member={defenderSlot}
              position={position}
              room={room}
              roundIndex={roundIndex}
              state={state}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
