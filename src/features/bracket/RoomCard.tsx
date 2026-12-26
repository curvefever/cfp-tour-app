import { Fragment, type ReactNode, useState } from 'react';
import { isUncontestedRoom, isWalkoverRoom } from '../../domain/tournament/room-results';
import { groupSeats } from '../../domain/tournament/group-standings';
import { type bracketRoundLabels } from '../../domain/tournament/bracket';
import { latestAbsenceRound, likelyAbsentInRound } from '../../domain/tournament/likely-absentees';
import { getGameFormat } from '../../domain/tournament/formats';
import { type RoundExitRule } from '../../domain/tournament/room-exits';
import { teamInRound } from '../../domain/tournament/member-history';
import { roomRows } from '../../domain/tournament/room-rows';
import { unitDisplay } from '../../domain/tournament/roster';
import { isMatchRound } from '../../domain/tournament/match-format';
import { roundMatchTag } from '../tournament/components/match-format-tag';
import { scoredTeamSize } from '../../domain/tournament/scoring';
import type { TournamentRound, TournamentState } from '../../domain/tournament/types';
import { cn, roomHeaderClassName } from '../../components/ui';
import { scoreRoomField } from '../presence/presence.shared';
import { useEditorsOf } from '../presence/PresenceProvider';
import { RoomEditingTag } from '../presence/RoomEditingTag';
import { ExitIcon } from '../tournament/components/ExitIcon';
import { type ExitLine, poolingExitLines, roomExitLines } from '../tournament/components/exit-lines';
import { GamesHeader } from './GameScores';
import { everyGameColumns, roomGameColumns } from '../../domain/tournament/game-columns';
import { placesLine, type RankingRoomPlaces } from '../../domain/tournament/ranking-places';
import {
  type RowLayout,
  pinnedScrollPadding,
  pointsColumnClass,
  pointsWidth,
  resultColumnClass,
  roomShowsGameColumns,
  rowLayoutClasses,
} from './game-columns';
import { LoneUnitRow, RoomRow } from './RoomRow';
import type { RaceOutlook } from '../../domain/tournament/race-outlook';
import { roomRowResult } from '../../domain/tournament/room-row-result';
import { namesItsRooms, roomTitle } from '../tournament/components/room-title';
import { destinationLabel } from '../tournament/components/exit-text';
import { isRoundDone, isRoundReached } from '../../domain/tournament/round-columns';
import { wentOnBeforeCorrection } from '../../domain/tournament/past-room-corrections';
import { canSetPointsByHand } from '../../domain/tournament/points-by-hand';
import { CorrectedMark } from './CorrectionMarks';
import { PointsByHandButton, PointsByHandPanel } from './PointsByHandPanel';
import { correctionsOfRoom, wentOnLine } from './correction-text';

/** The units of a group room that make its match void for the others: the absent ones, and the ones removed from the group. */
function voidingUnits(
  state: TournamentState,
  units: Array<{ name: string }>,
  absentNames: string[],
): string[] {
  const seats = groupSeats(state);
  return units.map((unit) => unit.name).filter((name) => absentNames.includes(name) || seats.isRemoved(name));
}

/** The round a likely absentee was last absent from, as the "ABS?" mark names it; undefined for any other unit. */
function absentSinceOf(
  state: TournamentState,
  roundIndex: number,
  name: string,
  likelyAbsent: Set<string>,
  labels: ReturnType<typeof bracketRoundLabels>,
): string | undefined {
  if (!likelyAbsent.has(name)) return undefined;
  const since = latestAbsenceRound(state, name, roundIndex);
  return since === null ? undefined : destinationLabel(since, labels);
}

/** The small header of a pooling room that shows points: SCORE and PTS. */
function PointsHeader({ wide }: { wide: boolean }) {
  return (
    <div className='flex h-5 items-center gap-2 px-3 text-[11px] font-extrabold tracking-[0.08em] text-cfp-text-dim'>
      <span className='w-4.5 shrink-0' />
      <span className='flex-1' />
      <span className={cn('shrink-0 text-right', resultColumnClass(true))}>SCORE</span>
      <span className={cn('shrink-0 text-right', pointsColumnClass(wide))}>PTS</span>
    </div>
  );
}

/**
 * Whether a lone unit's room reads as "treated as a bye": true for rounds
 * whose results feed standings or plain per-room advancement (pooling,
 * no-elim warm-up, single elimination, Semis) and for Kings Valley (a lone
 * room holds its place -- neither promoted nor cut, per
 * kingsValleyRoundMoves, kings-valley.ts -- so it plays next round same
 * as an ordinary bye). Not for waterfall rounds (fixed rank bands per room)
 * or double-elimination rounds (winners/losers routing).
 */
function isByeLikeRound(round: TournamentRound): boolean {
  return !round.isWaterfall && !round.bracket && !round.isFinal;
}

/** The rows in the order of `order` (a unit not in it goes last), their places and points as they are. */
function inOrderOf<T extends { position: number }>(rows: T[], order: number[]): T[] {
  const at = (row: T) => {
    const index = order.indexOf(row.position);
    return index === -1 ? order.length : index;
  };
  return [...rows].sort((a, b) => at(a) - at(b));
}

/** A room's card: a header with its title (brand blue; the lighter fold ground for a room not drawn yet), then its content. */
export function RoomFrame({
  children,
  corner,
  future = false,
  lines = [],
  matchTag,
  note,
  presenceField,
  scroll,
  title,
}: {
  children: ReactNode;
  /** Small controls at the right of the header (before the arrow icon), or in a thin strip above the rows when the room has no header. */
  corner?: ReactNode;
  future?: boolean;
  /** The round's match format ("BEST OF 3"), repeated small in the header; none for a round of one game. */
  matchTag?: string;
  /** A line under the title: the places a ranking room decides. */
  note?: string;
  /** The presence field of the room's score boxes: who else is typing in them shows before `corner`. */
  presenceField?: string;
  /** The rows have game cells wider than the card: it scrolls them sideways (where `layout` says), the names fixed on the left; the points column's width, for the pinned end. */
  scroll?: { layout: RowLayout; points: number };
  /** Where the room's places go: shown by the arrow icon at the right of the header (no icon without lines). */
  lines?: ExitLine[];
  /** Null for the one room of a Custom bracket round: no header, the round's title bar carries its name and its arrow. */
  title: string | null;
}) {
  const editors = useEditorsOf(presenceField);
  const controls =
    editors || corner ? (
      <>
        {editors ? <RoomEditingTag names={editors} /> : null}
        {corner}
      </>
    ) : null;
  return (
    <div className='relative rounded-xs bg-surface outline-2 outline-cfp-game-frame'>
      {title === null ? null : (
        <div
          className={cn(
            'flex h-8.5 items-center pr-1.5 pl-3',
            future ? 'bg-cfp-game-fold text-foreground' : 'bg-primary text-on-primary',
          )}
        >
          <h3 className={roomHeaderClassName}>{title}</h3>
          {matchTag ? (
            <span
              className={cn(
                'ml-2 rounded-xs px-1.5 py-0.5 text-[10px] leading-none font-extrabold whitespace-nowrap',
                future ? 'bg-foreground/10 text-cfp-text-soft' : 'bg-on-primary/20 text-on-primary',
              )}
            >
              {matchTag}
            </span>
          ) : null}
          <span className='flex-1' />
          {controls ? (
            // With a name in it, this span gives up its width first, so the name is cut and the title stays whole.
            <span className={cn('flex items-center gap-1.5 pr-1.5', editors && 'min-w-0 shrink-[100]')}>
              {controls}
            </span>
          ) : null}
          <ExitIcon label={`Where players go from ${title}`} lines={lines} />
        </div>
      )}
      {title === null && controls ? (
        <div className='flex items-center justify-end gap-1.5 px-3 pt-1.5 text-foreground'>{controls}</div>
      ) : null}
      {note ? <div className='px-3 pt-1.5 pb-0.5 text-xs font-bold text-muted'>{note}</div> : null}
      {scroll ? (
        <div className={rowLayoutClasses(scroll.layout).card} style={pinnedScrollPadding(scroll.points)}>
          <div className={rowLayoutClasses(scroll.layout).rows}>{children}</div>
        </div>
      ) : (
        children
      )}
    </div>
  );
}

export function RoomCard({
  state,
  roundIndex,
  roomIndex,
  exitState,
  exitRule,
  rowsEditable,
  followKey,
  labels,
  luckyNames,
  outlook,
  resolvedTieNames,
  pendingTieNames,
  points,
  resultCodes,
  handReasons,
  rankingPlaces,
  correctButton,
  plain = false,
  rowOrder,
}: {
  state: TournamentState;
  roundIndex: number;
  roomIndex: number;
  /** The state the rows' Through and Out colours are read from (`RoundRoomContext.exitState`); the state itself when absent. */
  exitState?: TournamentState;
  exitRule: RoundExitRule;
  rowsEditable: boolean;
  followKey: string | null;
  labels: ReturnType<typeof bracketRoundLabels>;
  luckyNames: string[];
  /** What the round's race says of each candidate (`RoundRoomContext.outlook`). */
  outlook: Map<string, RaceOutlook>;
  resolvedTieNames: Set<string>;
  pendingTieNames: Set<string>;
  /** What each unit earned in this round (a pooling round that counts), or null when the round shows no points. */
  points: Map<string, number> | null;
  /** Match-result scoring: each unit's result codes in this round, shown beside its points; null otherwise. */
  resultCodes: Map<string, string> | null;
  /** The reason of each unit's points set by hand in this round (they carry a ✎ with it); null when the round shows no points. */
  handReasons: Map<string, string> | null;
  /** The places a ranking round's rooms decide, as Rankings numbers them; null elsewhere and until Rankings has them. */
  rankingPlaces: RankingRoomPlaces | null;
  /** The ✎ button that opens the room's correction box, for an admin on a room that can be corrected. */
  correctButton?: ReactNode;
  /** The room as the correction box draws it: no corrected mark, no line of where its units were sent. */
  plain?: boolean;
  /** The seats in the order the rows keep whatever their places become (the correction box: a row does not jump away from the box being typed in). */
  rowOrder?: number[];
}) {
  // The row whose points by hand are open under it (`rowKeyOf`).
  const [openHand, setOpenHand] = useState<string | number | null>(null);
  const round = state.rounds[roundIndex];
  const room = roomIndex + 1;
  const units = (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room);
  const bands = exitRule.kind === 'per-room' ? exitRule.rooms[roomIndex] : [];
  const title = roomTitle(round, roomIndex);
  const lines =
    exitRule.kind === 'per-room'
      ? roomExitLines(bands, labels)
      : poolingExitLines(state, roundIndex, units.length);
  // Only Kings Valley has a band for a lone room ("1 stay"); roundExitRule gives every other bye-like round none here.
  if (isByeLikeRound(round) && isUncontestedRoom(state, roundIndex, room)) {
    return (
      <RoomFrame lines={lines} title={title}>
        <LoneUnitRow
          followed={followKey === units[0].name}
          name={units[0].name}
          note={round.isGroupStage ? 'No opponent — the match is void, no score needed' : undefined}
          handReason={handReasons?.get(units[0].name)}
          points={round.isGroupStage || !points ? undefined : (points.get(units[0].name) ?? null)}
          resultCode={resultCodes?.get(units[0].name)}
          state={state}
          widePoints={resultCodes !== null}
        />
      </RoomFrame>
    );
  }
  const reached = isRoundReached(state, roundIndex);
  const ordered = roomRows(state, roundIndex, room, { ordered: reached });
  const { complete } = ordered;
  const rows = rowOrder ? inOrderOf(ordered.rows, rowOrder) : ordered.rows;
  const showResults = reached && complete;
  // The colours follow where the units went: for a corrected round the rows as it was sent on, not the typed scores.
  const colourRows =
    exitState && exitState !== state ? roomRows(exitState, roundIndex, room, { ordered: reached }) : ordered;
  const colourOf = (entry: (typeof rows)[number]) =>
    colourRows.rows.find((candidate) => candidate.name === entry.name) ?? entry;
  const colourComplete = colourRows.complete && reached;
  const absentNames = rows.filter((row) => row.absent).map((row) => row.name);
  const likelyAbsent = likelyAbsentInRound(state, roundIndex, room);
  // A group room with an absent or removed unit is void for the unit that turned up (per-match standings).
  const gone = round.isGroupStage ? voidingUnits(state, units, absentNames) : [];
  const voidMatch = gone.length > 0 && gone.length < units.length;
  // A walkover room: the unit that showed up has its walkover points, the absent one 0 (a group room is void instead).
  const walkover = !round.isGroupStage && isWalkoverRoom(state, roundIndex, room);
  const walkoverEarned = walkover && rows.some((row) => !row.absent && points?.has(row.name));
  const pointsOf = (entry: (typeof rows)[number]): number | null | undefined => {
    if (!points) return undefined;
    return points.get(entry.name) ?? (walkoverEarned && entry.absent ? 0 : null);
  };
  // In the correction box a row is its seat: a rename there must not remount the box a score is being typed in.
  const rowKeyOf = (entry: (typeof rows)[number]) => (plain ? entry.position : entry.name);
  const memberInputs = scoredTeamSize(state);
  const placesRange = rankingPlaces?.byRoom.get(room);
  const placesNote = placesRange ? placesLine(placesRange) : undefined;
  // A multi-game room has a cell per game: the score in columns for viewers, a box for an admin's round in play (the
  // Final has its own view). The correction box stacks the boxes under the name at every width.
  const gameColumns = roomShowsGameColumns(round);
  const layout: RowLayout = !rowsEditable ? 'viewer' : plain ? 'edit-stacked' : 'edit';
  const games = round.numGames ?? 1;
  const columns = !gameColumns
    ? []
    : rowsEditable
      ? everyGameColumns(games)
      : roomGameColumns(state, roundIndex, room);
  const sentLine = plain ? null : wentOnLine(wentOnBeforeCorrection(state, roundIndex, room), state);
  const hasCorner =
    !plain && (Boolean(correctButton) || correctionsOfRoom(state, roundIndex, room).length > 0);
  const corner = !hasCorner ? undefined : (
    <>
      <CorrectedMark room={room} roundIndex={roundIndex} state={state} />
      {correctButton}
    </>
  );
  return (
    <RoomFrame
      corner={corner}
      lines={lines}
      matchTag={roundMatchTag(state, roundIndex)}
      note={placesNote}
      presenceField={scoreRoomField(roundIndex, room)}
      scroll={gameColumns ? { layout, points: points ? pointsWidth(resultCodes !== null) : 0 } : undefined}
      title={namesItsRooms(round) ? title : null}
    >
      {gameColumns ? (
        <GamesHeader
          columns={columns}
          label={points ? 'SCORE' : isMatchRound(round) ? 'WINS' : 'TOTAL'}
          layout={layout}
          points={Boolean(points)}
          widePoints={resultCodes !== null}
        />
      ) : points ? (
        <PointsHeader wide={resultCodes !== null} />
      ) : null}
      {rows.map((entry, index) => {
        const lucky = luckyNames.includes(entry.name);
        const pendingTie = showResults && pendingTieNames.has(entry.name);
        const coloured = colourOf(entry);
        const { result, star } = roomRowResult({
          rule: exitRule,
          bands,
          rank: coloured.rank,
          absentee: coloured.fate,
          lucky,
          outlook: outlook.get(entry.name),
          pendingTie,
          roomComplete: colourComplete,
          roundDecided: isRoundDone(state, roundIndex),
        });
        const canHand = rowsEditable && points !== null && canSetPointsByHand(state, roundIndex, entry.name);
        const rowKey = rowKeyOf(entry);
        return (
          <Fragment key={rowKey}>
            <RoomRow
              handButton={
                canHand ? (
                  <PointsByHandButton
                    name={unitDisplay(state, entry.name).label}
                    onOpen={() => setOpenHand((current) => (current === rowKey ? null : rowKey))}
                    open={openHand === rowKey}
                  />
                ) : undefined
              }
              handReason={handReasons?.get(entry.name)}
              absentSince={absentSinceOf(state, roundIndex, entry.name, likelyAbsent, labels)}
              followed={followKey === entry.name}
              gameColumns={gameColumns}
              columns={columns}
              finalPlace={rankingPlaces?.byName.get(entry.name)}
              layout={layout}
              index={index}
              inputsPerTeam={rowsEditable ? memberInputs : undefined}
              manual={Boolean(units.find((unit) => unit.name === entry.name)?.manual)}
              pendingTie={pendingTie}
              points={pointsOf(entry)}
              resultCode={resultCodes?.get(entry.name)}
              voided={voidMatch && !gone.includes(entry.name)}
              widePoints={resultCodes !== null}
              resolvedTie={resolvedTieNames.has(entry.name)}
              result={result}
              room={room}
              row={entry}
              roundIndex={roundIndex}
              rowsEditable={rowsEditable}
              showResults={showResults}
              star={star}
              state={state}
              team={teamInRound(state, entry.name, roundIndex)}
              teamSize={getGameFormat(state.gameFormat)?.teamSize ?? 0}
            />
            {canHand && openHand === rowKey ? (
              <PointsByHandPanel
                draftRoom={plain ? room : undefined}
                name={entry.name}
                onClose={() => setOpenHand(null)}
                roundIndex={roundIndex}
                state={state}
              />
            ) : null}
          </Fragment>
        );
      })}
      {sentLine ? <div className='px-3 py-1.5 text-xs font-bold text-muted'>{sentLine}</div> : null}
    </RoomFrame>
  );
}
