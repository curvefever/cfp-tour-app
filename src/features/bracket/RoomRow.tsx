import type { ReactNode } from 'react';
import { unitDisplay } from '../../domain/tournament/roster';
import { scoreKey, scoredMemberSlots } from '../../domain/tournament/scoring';
import type { TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { Badge, ScoreInput, cn } from '../../components/ui';
import { LuckyStar } from '../tournament/components/LuckyStar';
import { ResultStripe } from '../tournament/components/ResultStripe';
import type { RoomRowUnit } from '../../domain/tournament/room-rows';
import { type RowResult, roomRowClass, rowSurfaceClasses } from '../tournament/components/result-row';
import { ManualMarker } from './RowMarks';
import { SeatSwapName } from './SeatSwap';
import { BracketScoreInput, GameBoxes, MemberLabel, TeamMembers, compactScoreClass } from './ScoreFields';
import { GameCells } from './GameScores';
import {
  type RowLayout,
  type RowLayoutClasses,
  pointsColumnClass,
  resultColumnClass,
  rowLayoutClasses,
} from './game-columns';
import { PointsCell } from './PointsCell';
import type { GameColumn } from '../../domain/tournament/game-columns';
import { roomGameScores, runningResult, winsBox } from './room-row-inputs';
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

/** One line of a room card's row: place, result stripe, name with its marks, and the score (or the score boxes). */
function RowLine({
  children,
  place,
  result,
  stripe = 'line',
  cells,
  end,
  classes = rowLayoutClasses('viewer'),
  endOffGrid = false,
  member = false,
}: {
  children: ReactNode;
  place: string | null;
  result: RowResult;
  stripe?: StripeFit;
  /** The game cells of a row with game columns, after the place, the stripe and the name, which stay put while the cells scroll. */
  cells?: ReactNode;
  /** The result and the points of a row with game columns: they stay put on the right. */
  end?: ReactNode;
  classes?: RowLayoutClasses;
  /** The end holds nothing but the room a result takes (a member's line): a phone's grid leaves it out. */
  endOffGrid?: boolean;
  /** A member's line under a team's: it keeps its distance from the line above. */
  member?: boolean;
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
    <div className={cn(classes.line, member && classes.member)}>
      <div className={cn('flex min-w-0 items-center gap-2', classes.lead)}>{lead}</div>
      {cells}
      <span className={cn('flex items-center gap-2', classes.end, endOffGrid && classes.offGrid)}>{end}</span>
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
  /** Whether the row has a cell per game: the scores for viewers, a score box for an admin's round in play (never a single-game room). */
  gameColumns: boolean;
  /** The columns of the row's room when `gameColumns` and no box: a game each, then the games not played in one. */
  columns: GameColumn[];
  /** Where the game cells stand (`rowLayoutClasses`). */
  layout: RowLayout;
  /** The final place of a unit of a ranking room, as Rankings numbers it; absent elsewhere and until Rankings has it. */
  finalPlace?: number;
}

const memberBoxClass = 'h-8 w-14 shrink-0 px-2 text-right text-[15px] font-bold max-[700px]:h-11';

/**
 * The boxes of an editable team row that scores every member (Sum of members), one game: two equal columns, each cell the
 * member's name (it wraps) and their box, so two members take a line, three and four two, five three.
 */
function MemberInputs({ props, slots }: { props: RoomRowProps; slots: number[] }) {
  const { state, roundIndex, room, team } = props;
  const { name, position } = props.row;
  return (
    <div className='mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1.5'>
      {slots.map((memberIndex) => {
        const member = team?.members?.[memberIndex];
        const cell = 'flex items-center justify-between gap-2 text-[13px] text-muted';
        if (!member) {
          return (
            <div className={cell} key={memberIndex}>
              <span />
              <ScoreInput className={memberBoxClass} disabled placeholder='—' />
            </div>
          );
        }
        const key = scoreKey(roundIndex, room, position, null, memberIndex);
        return (
          <label className={cell} key={key}>
            <MemberLabel
              className='min-w-0 wrap-break-word'
              memberIndex={memberIndex}
              memberName={member.name}
              name={name}
              roundIndex={roundIndex}
              state={state}
            />
            <BracketScoreInput
              className={memberBoxClass}
              room={room}
              roundIndex={roundIndex}
              scoreKey={key}
              state={state}
            />
          </label>
        );
      })}
    </div>
  );
}

/** What a member's line leaves under the result column of a team's line: its room, so the boxes keep their columns. */
function ResultSpacer({
  pointsColumn,
  resultWidth,
  wide,
}: {
  pointsColumn: boolean;
  resultWidth?: string;
  wide: boolean;
}) {
  return (
    <>
      <span className={cn('shrink-0', resultWidth)} />
      {pointsColumn ? <span className={cn('shrink-0', pointsColumnClass(wide))} /> : null}
    </>
  );
}

/**
 * The lines of an editable team row of several games that scores every member (Sum of members): one per member under
 * the team's line, the member's name in the lead and a box per game in the same columns as the team's. A phone puts
 * each member's boxes under their name.
 */
function MemberLines({
  props,
  slots,
  classes,
  spacer,
}: {
  props: RoomRowProps;
  slots: number[];
  classes: RowLayoutClasses;
  spacer: ReactNode;
}) {
  const { state, roundIndex, room, team, row } = props;
  return slots.map((memberIndex) => {
    const member = team?.members?.[memberIndex];
    const memberName = member?.name ?? '—';
    return (
      <RowLine
        cells={
          <GameBoxes
            classes={classes}
            member={memberIndex}
            name={member ? memberName : `${unitDisplay(state, row.name).label}, member ${memberIndex + 1}`}
            position={row.position}
            room={room}
            roundIndex={roundIndex}
            state={state}
            vacant={!member}
          />
        }
        classes={classes}
        end={spacer}
        endOffGrid
        key={memberIndex}
        member
        place={null}
        result=''
      >
        <MemberLabel
          className='min-w-0 text-[13px] wrap-break-word text-muted'
          memberIndex={memberIndex}
          memberName={memberName}
          name={row.name}
          roundIndex={roundIndex}
          state={state}
        />
      </RowLine>
    );
  });
}

export function RoomRow(props: RoomRowProps) {
  const { state, roundIndex, room, index, result, star, showResults, rowsEditable, layout } = props;
  const { name, position, score, absent, place, shared: sharedPlace } = props.row;
  const { followed, manual, pendingTie, resolvedTie, teamSize, inputsPerTeam, team } = props;
  const { gameColumns, columns } = props;
  const unit = teamSize ? unitDisplay(state, name) : null;
  const label = unit?.label ?? name;
  const pointsColumn = props.points !== undefined;
  const gameScores =
    gameColumns && !rowsEditable && !absent ? roomGameScores(state, roundIndex, room, position) : null;
  const classes = rowLayoutClasses(layout);
  // The result sits in a fixed-width column when a points column or the game cells need to line up with their header.
  const resultWidth = pointsColumn || gameColumns ? resultColumnClass(pointsColumn) : undefined;
  // What the games typed so far add up to (wins in a Best-of match, the total otherwise), lighter than a result.
  const running = runningResult(state, roundIndex, room, position, rowsEditable);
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
  ) : running !== null ? (
    <span
      className={cn(
        'ml-auto flex shrink-0 items-center justify-end text-[15px] font-bold text-muted',
        resultWidth,
      )}
      title={running.title}
    >
      {running.value}
    </span>
  ) : resultWidth ? (
    <span className={cn('ml-auto shrink-0', resultWidth)} />
  ) : null;
  // A team row that scores every member (Sum of members) has a box for each of them; the member line gives way to them.
  // Save your Buddy has one box, the defender's, entered like One score per team's: the members stay on the line.
  const slots = inputsPerTeam ? scoredMemberSlots(state, name, roundIndex, inputsPerTeam) : [];
  const everyMemberHasBox = Boolean(inputsPerTeam) && slots.length === inputsPerTeam;
  const defenderSlot = slots.length > 0 && !everyMemberHasBox ? slots[0] : undefined;
  const defenderVacant = defenderSlot !== undefined && !team?.members?.[defenderSlot];
  const memberLine = Boolean(unit?.members?.length) && !everyMemberHasBox;
  // A one-game row with a single box takes it on its own line, in the score's place; a room of several games has a box
  // per game in the cells, and one per member and game when every member has one.
  const boxes = rowsEditable && gameColumns;
  const inlineInput = rowsEditable && !gameColumns && !everyMemberHasBox;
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
  const oneBox = defenderVacant ? (
    <ScoreInput className={cn(compactScoreClass, 'ml-auto')} disabled placeholder='—' />
  ) : (
    <BracketScoreInput
      room={room}
      roundIndex={roundIndex}
      scoreKey={scoreKey(roundIndex, room, position, null, defenderSlot ?? null)}
      state={state}
    />
  );
  const resultCells = (
    <>
      {inlineInput ? oneBox : scoreText}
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
    stripe: inlineInput && !memberLine ? 'fixed' : memberLine ? 'member-line' : 'line',
  } as const;
  // The cells after the name: a box per game (none on a team's own line when its members have them), or the scores.
  const cells = !gameColumns ? undefined : !boxes ? (
    <GameCells columns={columns} scores={gameScores} />
  ) : everyMemberHasBox ? null : (
    <GameBoxes
      classes={classes}
      member={defenderSlot}
      name={label}
      position={position}
      room={room}
      roundIndex={roundIndex}
      state={state}
      vacant={defenderVacant}
    />
  );
  return (
    <div className={cn(roomRowClass, rowSurfaceClasses(index, followed))}>
      {gameColumns ? (
        // Game cells beside the name: the name and the result keep their place while the games scroll.
        <RowLine {...rowProps} cells={cells} classes={classes} end={resultCells}>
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
      {boxes && everyMemberHasBox ? (
        <MemberLines
          classes={classes}
          props={props}
          slots={slots}
          spacer={
            <ResultSpacer
              pointsColumn={pointsColumn}
              resultWidth={resultWidth}
              wide={props.widePoints === true}
            />
          }
        />
      ) : null}
      {rowsEditable && !gameColumns && everyMemberHasBox ? (
        <MemberInputs props={props} slots={slots} />
      ) : null}
    </div>
  );
}
