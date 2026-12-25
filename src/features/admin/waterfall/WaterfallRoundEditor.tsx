import { useState, type KeyboardEvent } from 'react';
import { MAX_WIN_TARGET, MIN_WIN_TARGET } from '../../../domain/tournament/match-format';
import { QUAL_LABEL } from '../../../domain/tournament/waterfall-graph-text';
import { defaultWinsOf } from '../../../domain/tournament/waterfall-draft-win-defaults';
import { typedWins, winsSourceKey } from '../../../domain/tournament/waterfall-draft-wins';
import {
  groupRoomByDestination,
  groupRoomWithOut,
  MAX_WATERFALL_ROOM_SIZE,
  roomCountOf,
  seatsOf,
  type WaterfallColumnChoices,
  type WaterfallDraft,
  type WaterfallDraftBest,
  type WaterfallDraftRound,
  type WaterfallMatch,
  type WaterfallSlotDestination,
} from '../../../domain/tournament/waterfall-draft';
import { Button, Input, Select } from '../../../components/ui';
import { ordinal } from '../../../lib/ordinal';
import { cn } from '../../../components/ui/cn';
import { WaterfallBestField } from './WaterfallBestField';
import {
  destinationColor,
  destinationName,
  formatRanks,
  describeRankLabels,
  readRoomSizes,
  roomSizesField,
  roomSizesSummary,
  fieldLabelClass,
  QUAL_TABLE_END,
  standingsSourceName,
  slotKey,
} from './waterfall-format';
import { MAX_ROOMS_PER_ROUND, roomLetter } from '../../../domain/tournament/room-letter';

export interface RoundEditorActions {
  onPickSlot: (room: number, rank: number, extend: boolean) => void;
  onSelectAll: () => void;
  onClearPicked: () => void;
  onMirrorChange: (mirror: boolean) => void;
  /** Destination is a round label or 'eliminated'. */
  onSend: (destination: string) => void;
  /** Returns an error message, or null when the rename went through. */
  onRename: (name: string) => string | null;
  /** The rooms the round gets: one size per room. */
  onResize: (roomSizes: number[]) => void;
  onSetFinal: (isFinal: boolean) => void;
  onSetRanking: (isRanking: boolean) => void;
  /** A whole column number, or null to leave the round's column automatic. */
  onSetColumn: (column: number | null) => void;
  /** The round's own match format, or null for the default. */
  onSetMatch: (match: WaterfallMatch | null) => void;
  /** The round's "Best of a place", or null to take it away. */
  onSetBest: (best: WaterfallDraftBest | null) => void;
  /** The wins the unit arriving by the band from `sourceKey` into the WINS round `destination` needs, or null for the default by column. */
  onSetWins: (destination: string, sourceKey: string, wins: number | null) => void;
  onDelete: () => void;
  /** Shows more ranks in the qualification table (only offered while the head count isn't known). */
  onAddRanks?: () => void;
}

const MAX_ROUND_NAME_LENGTH = 30;

/** Where the Column select gets its numbers; absent when the columns aren't shown. */
export interface RoundColumnInfo {
  /** The round's column as validation numbers it, undefined while that can't be worked out. */
  current?: number;
  /** What the select offers, null while the columns can't be worked out. */
  choices: WaterfallColumnChoices | null;
}

const AUTOMATIC_VALUE = 'automatic';

/** The round's column: a select the organiser changes, or the same select disabled (a round that has started, or a read-only view). */
function ColumnField({
  round,
  info,
  onSetColumn,
}: {
  round: WaterfallDraftRound;
  info: RoundColumnInfo;
  onSetColumn?: (column: number | null) => void;
}) {
  const { choices } = info;
  if (!onSetColumn) {
    return (
      <label className={cn(fieldLabelClass, 'w-52')}>
        Column
        <Select className='mt-1' disabled value='shown'>
          <option value='shown'>
            {info.current === undefined ? 'Not known' : `Column ${info.current}`}
            {round.column === null ? ' (automatic)' : ''}
          </option>
        </Select>
      </label>
    );
  }
  const numbers = choices?.numbers ?? (round.column === null ? [] : [round.column]);
  return (
    <label className={cn(fieldLabelClass, 'w-52')}>
      Column
      <Select
        className='mt-1'
        onChange={(event) =>
          onSetColumn(event.target.value === AUTOMATIC_VALUE ? null : Number(event.target.value))
        }
        value={round.column === null ? AUTOMATIC_VALUE : String(round.column)}
      >
        <option value={AUTOMATIC_VALUE}>
          {choices ? `Automatic (column ${choices.automatic})` : 'Automatic'}
        </option>
        {numbers.map((number) => (
          <option key={number} value={number}>
            Column {number}
          </option>
        ))}
      </Select>
    </label>
  );
}

const DEFAULT_MATCH_VALUE = 'default';
const UNEVEN_WINS: WaterfallMatch = { kind: 'wins' };
const MATCH_CHOICES: WaterfallMatch[] = [
  { kind: 'games', games: 2 },
  { kind: 'games', games: 3 },
  { kind: 'games', games: 4 },
  { kind: 'best-of', bestOf: 3 },
  { kind: 'best-of', bestOf: 5 },
  { kind: 'best-of', bestOf: 7 },
];

function matchValue(match: WaterfallMatch | null): string {
  if (match === null) return DEFAULT_MATCH_VALUE;
  if (match.kind === 'wins') return 'wins';
  return match.kind === 'best-of' ? `best-of-${match.bestOf}` : `games-${match.games}`;
}

const gamesText = (games: number) => (games === 1 ? '1 game' : `${games} games`);

function matchLabel(match: WaterfallMatch): string {
  if (match.kind === 'wins') return 'Uneven wins';
  if (match.kind === 'best-of') return `Best of ${match.bestOf}`;
  return match.games === 1 ? '1 game' : `${match.games} games, summed`;
}

/** Uneven wins is for a head-to-head match: one room of two. */
function isOneRoomOfTwo(round: Pick<WaterfallDraftRound, 'roomSizes'>): boolean {
  return round.roomSizes.length === 1 && round.roomSizes[0] === 2;
}

/** The round's match format: a select the organiser changes, or the same select disabled (a round that has started, or a read-only view). */
function MatchField({
  round,
  finalsMatch,
  onSetMatch,
}: {
  round: WaterfallDraftRound;
  finalsMatch?: WaterfallMatch;
  onSetMatch?: (match: WaterfallMatch | null) => void;
}) {
  const defaultLabel = !round.isFinal
    ? '1 game'
    : finalsMatch === undefined
      ? 'Finals format'
      : `Finals format (${finalsMatch.kind === 'games' ? gamesText(finalsMatch.games) : matchLabel(finalsMatch)})`;
  // A format typed into the graph text that the list doesn't offer (BO9, GAMES 1 on the Final) stays selectable.
  const offered = isOneRoomOfTwo(round) ? [...MATCH_CHOICES, UNEVEN_WINS] : MATCH_CHOICES;
  const unlisted =
    round.match !== null && !offered.some((choice) => matchValue(choice) === matchValue(round.match))
      ? round.match
      : null;
  const choices = unlisted ? [...offered, unlisted] : offered;
  return (
    <label className={cn(fieldLabelClass, 'w-52')}>
      Match
      <Select
        className='mt-1'
        disabled={!onSetMatch}
        onChange={(event) =>
          onSetMatch?.(choices.find((choice) => matchValue(choice) === event.target.value) ?? null)
        }
        value={matchValue(round.match)}
      >
        <option value={DEFAULT_MATCH_VALUE}>{defaultLabel}</option>
        {choices.map((choice) => (
          <option key={matchValue(choice)} value={matchValue(choice)}>
            {matchLabel(choice)}
          </option>
        ))}
      </Select>
    </label>
  );
}

function RoundSettings({
  round,
  actions,
  columns,
  finalsMatch,
}: {
  round: WaterfallDraftRound;
  actions: RoundEditorActions;
  columns?: RoundColumnInfo;
  finalsMatch?: WaterfallMatch;
}) {
  const [name, setName] = useState(round.label);
  const [rooms, setRooms] = useState(String(roomCountOf(round)));
  const [size, setSize] = useState(roomSizesField(round.roomSizes));
  const [nameError, setNameError] = useState('');
  const [sizeError, setSizeError] = useState('');
  const blurOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') event.currentTarget.blur();
  };

  const commitName = () => {
    const wanted = name.trim();
    if (wanted === round.label) return setName(round.label);
    const error = actions.onRename(wanted);
    setNameError(error ?? '');
    if (error) setName(round.label);
  };
  const restoreSize = (error: string) => {
    setRooms(String(roomCountOf(round)));
    setSize(roomSizesField(round.roomSizes));
    setSizeError(error);
  };
  const commitSize = () => {
    const read = readRoomSizes({
      sizesText: size,
      roomsText: rooms,
      current: round.roomSizes,
      maxSize: MAX_WATERFALL_ROOM_SIZE,
      maxRooms: MAX_ROOMS_PER_ROUND,
    });
    if (!read.ok) return restoreSize(read.error);
    setSizeError('');
    if (read.roomSizes.join('+') !== round.roomSizes.join('+')) actions.onResize(read.roomSizes);
  };

  return (
    <div>
      <div className='flex flex-wrap items-end gap-3'>
        <label className={cn(fieldLabelClass, 'w-32')}>
          Name
          <Input
            className='mt-1'
            maxLength={MAX_ROUND_NAME_LENGTH}
            onBlur={commitName}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={blurOnEnter}
            value={name}
          />
        </label>
        <label className={cn(fieldLabelClass, 'w-24')}>
          Rooms
          <Input
            className='mt-1'
            inputMode='numeric'
            onBlur={commitSize}
            onChange={(event) => setRooms(event.target.value)}
            onKeyDown={blurOnEnter}
            value={rooms}
          />
        </label>
        <label
          className={cn(fieldLabelClass, 'w-32')}
          title='One number for every room, or one number per room: 8, 8, 7'
        >
          Players per room
          <Input
            className='mt-1'
            onBlur={commitSize}
            onChange={(event) => setSize(event.target.value)}
            onKeyDown={blurOnEnter}
            value={size}
          />
        </label>
        {columns ? <ColumnField info={columns} onSetColumn={actions.onSetColumn} round={round} /> : null}
        <MatchField finalsMatch={finalsMatch} onSetMatch={actions.onSetMatch} round={round} />
        <label className='flex items-center gap-2 pb-2 text-sm'>
          <input
            checked={round.isFinal}
            className='size-4 accent-primary'
            onChange={(event) => actions.onSetFinal(event.target.checked)}
            type='checkbox'
          />
          This is the Final
        </label>
        <label
          className='flex items-center gap-2 pb-2 text-sm'
          title='A placement match: everyone in it goes out, ranked below the other rounds of its column.'
        >
          <input
            checked={round.isRanking === true}
            className='size-4 accent-primary'
            onChange={(event) => actions.onSetRanking(event.target.checked)}
            type='checkbox'
          />
          Ranking match
        </label>
        <span className='flex-1' />
        <Button onClick={actions.onDelete} size='sm' variant='danger'>
          Delete round
        </Button>
      </div>
      {nameError ? <p className='mt-1 text-xs text-danger'>{nameError}</p> : null}
      {sizeError ? <p className='mt-1 text-xs text-danger'>{sizeError}</p> : null}
    </div>
  );
}

function SelectionToolbar({
  destinations,
  pickedCount,
  mirror,
  showMirror,
  actions,
}: {
  destinations: WaterfallDraftRound[];
  pickedCount: number;
  mirror: boolean;
  /** "Apply to every room": a round has rooms, the qualification table doesn't. */
  showMirror: boolean;
  actions: RoundEditorActions;
}) {
  return (
    <div className='mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-surface-low px-3 py-2.5'>
      <span className='text-sm text-muted'>
        {pickedCount > 0
          ? `${pickedCount} slot${pickedCount > 1 ? 's' : ''} selected`
          : 'Click a rank to select it. Shift-click selects a range.'}
      </span>
      <Button onClick={actions.onSelectAll} size='sm' variant='ghost'>
        Select all
      </Button>
      <Button disabled={pickedCount === 0} onClick={actions.onClearPicked} size='sm' variant='ghost'>
        Clear selection
      </Button>
      <span className='flex-1' />
      {showMirror ? (
        <label className='flex items-center gap-2 text-sm'>
          <input
            checked={mirror}
            className='size-4 accent-primary'
            onChange={(event) => actions.onMirrorChange(event.target.checked)}
            type='checkbox'
          />
          Apply to every room
        </label>
      ) : null}
      <div className='w-52'>
        <Select
          aria-label='Send selected ranks to'
          disabled={pickedCount === 0}
          onChange={(event) => event.target.value && actions.onSend(event.target.value)}
          value=''
        >
          <option value=''>Send selected to…</option>
          {destinations.map((candidate) => (
            <option key={candidate.label} value={candidate.label}>
              {candidate.label}
            </option>
          ))}
          <option value='eliminated'>Eliminated</option>
        </Select>
      </div>
    </div>
  );
}

/** Whether the round called `label` plays uneven wins, so the bands into it carry the wins each unit needs. */
function playsUnevenWins(draft: WaterfallDraft, label: string): boolean {
  return draft.rounds.find((round) => round.label === label)?.match?.kind === 'wins';
}

/**
 * The "Wins needed" box of a band into a WINS round: empty with the default by column as its hint, and typing writes
 * `WINS n` on the band. Without `onSetWins` (a read-only editor) it only says what the unit needs.
 */
function WinsNeededBox({
  draft,
  destination,
  sourceKey,
  onSetWins,
}: {
  draft: WaterfallDraft;
  destination: string;
  sourceKey: string;
  onSetWins?: RoundEditorActions['onSetWins'];
}) {
  const typed = typedWins(draft, destination, sourceKey);
  const fallback = defaultWinsOf(draft, destination, sourceKey);
  if (!onSetWins) {
    return (
      <span className='text-xs text-muted'>
        Wins needed in {destination}: {typed ?? fallback ?? 'not set'}
      </span>
    );
  }
  return (
    <label className='flex items-center gap-1.5 text-xs text-muted'>
      Wins needed in {destination}
      <Input
        aria-label={`Wins needed in ${destination}, from ${sourceKey.replace(/\.\d+$/, '')}`}
        className='w-32'
        inputMode='numeric'
        max={MAX_WIN_TARGET}
        min={MIN_WIN_TARGET}
        onChange={(event) => {
          const wins = Number.parseInt(event.target.value, 10);
          onSetWins(destination, sourceKey, Number.isNaN(wins) ? null : wins);
        }}
        placeholder={fallback === null ? 'type it' : `default: ${fallback}`}
        type='number'
        value={typed ?? ''}
      />
    </label>
  );
}

function slotDescription(destination: string | null): string {
  return destination === null ? 'eliminated' : `to ${destination}`;
}

/** One row of clickable rank slots: a room of a round, or the qualification table's standings. */
function SlotGrid({
  draft,
  slots,
  room,
  name,
  sourceLabel,
  onSetWins,
  summarizeOut,
  picked,
  onPickSlot,
  slotTitles,
  star,
}: {
  draft: WaterfallDraft;
  slots: WaterfallSlotDestination[];
  room: number;
  name: string;
  /** The round the slots belong to, or `Qual` for the standings: the source of the bands the wins boxes belong to. */
  sourceLabel: string;
  onSetWins?: RoundEditorActions['onSetWins'];
  /** What each rank is (a tooltip on its slot), rank 1 first. */
  slotTitles?: readonly string[];
  /** The rank the round's best of a place picks from: its slot carries a ★ and the line as its tooltip. */
  star?: { rank: number; title: string };
  /** The summary line also says where the ranks that are out go: a room does, the qualification table's open tail doesn't. */
  summarizeOut: boolean;
  picked: ReadonlySet<string>;
  onPickSlot?: RoundEditorActions['onPickSlot'];
}) {
  const summary = (summarizeOut ? groupRoomWithOut(slots) : groupRoomByDestination(slots))
    .map(({ destination, ranks }) => `${formatRanks(ranks)} → ${destinationName(destination)}`)
    .join('  ·  ');
  return (
    <div className='mt-4'>
      <div className='mb-1.5 flex flex-wrap items-baseline justify-between gap-2'>
        <b>{name}</b>
        <span className='font-mono text-xs text-muted'>{summary || 'nothing routed yet'}</span>
      </div>
      {groupRoomByDestination(slots)
        .filter(({ destination, ranks }) => ranks.length === 1 && playsUnevenWins(draft, destination))
        .map(({ destination }) => (
          <div className='mb-1.5' key={destination}>
            <WinsNeededBox
              destination={destination}
              draft={draft}
              onSetWins={onSetWins}
              sourceKey={winsSourceKey(sourceLabel, room)}
            />
          </div>
        ))}
      <div className='flex flex-wrap gap-1.5'>
        {slots.map((destination, index) => {
          const rank = index + 1;
          const starTitle = star?.rank === rank ? star.title : undefined;
          const isPicked = picked.has(slotKey(room, rank));
          const color = destinationColor(draft, destination);
          const className = cn(
            'flex min-h-13 w-14 flex-col items-center justify-center rounded-md border-2 px-0.5 leading-tight',
            isPicked && 'ring-2 ring-foreground',
          );
          const style = {
            borderColor: color,
            backgroundColor: `color-mix(in srgb, ${color} 13%, transparent)`,
          };
          const content = (
            <>
              <span className='text-base font-semibold tabular-nums'>
                {rank}
                {starTitle ? <span aria-hidden> ★</span> : null}
              </span>
              <span className='max-w-13 truncate text-[0.65rem]' style={{ color }}>
                {destinationName(destination)}
              </span>
            </>
          );
          const title = starTitle ?? slotTitles?.[index];
          const label = `${name}, rank ${rank}${title ? ` (${title})` : ''}, ${slotDescription(destination)}`;
          // No onPickSlot (a read-only editor): a plain div, not a button --
          // out of the tab order and with no click/hover affordance at all,
          // rather than a button that merely does nothing when pressed.
          return onPickSlot ? (
            <button
              aria-label={label}
              aria-pressed={isPicked}
              className={cn(className, 'cursor-pointer')}
              key={rank}
              onClick={(event) => onPickSlot(room, rank, event.shiftKey)}
              style={style}
              title={title}
              type='button'
            >
              {content}
            </button>
          ) : (
            <div aria-label={label} className={className} key={rank} style={style} title={title}>
              {content}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The ★ of a round's best of a place: its rank, and what the line does. */
function bestStar(best: WaterfallDraftBest | undefined): { rank: number; title: string } | undefined {
  if (!best) return undefined;
  return {
    rank: best.place,
    title: `Best ${best.count} of the ${ordinal(best.place)}s${best.byPoolingPlace ? ' by pooling place' : ''} → ${best.destination}; the others follow this slot`,
  };
}

function RoomSlots({
  draft,
  round,
  room,
  picked,
  onPickSlot,
  onSetWins,
}: {
  draft: WaterfallDraft;
  round: WaterfallDraftRound;
  room: number;
  picked: ReadonlySet<string>;
  onPickSlot?: RoundEditorActions['onPickSlot'];
  onSetWins?: RoundEditorActions['onSetWins'];
}) {
  return (
    <SlotGrid
      draft={draft}
      name={roomCountOf(round) > 1 ? `Room ${roomLetter(room + 1)}` : 'The room'}
      onPickSlot={onPickSlot}
      onSetWins={onSetWins}
      sourceLabel={round.label}
      picked={picked}
      room={room}
      slots={draft.routes[round.label]?.[room] ?? []}
      star={bestStar(draft.best?.[round.label])}
      summarizeOut
    />
  );
}

/**
 * The qualification table (or the groups) as a source: one slot per final standing (per rank of the group exit order),
 * routed like a room's ranks. A rank left as "out" is eliminated. `rankLabels` says what each exit rank is (groups only).
 */
export function QualificationTableEditor({
  draft,
  picked,
  actions,
  rankLabels,
}: {
  draft: WaterfallDraft;
  picked: ReadonlySet<string>;
  actions?: RoundEditorActions;
  /** One short label per rank, rank 1 first: "Group winners", "Runners-up"; null while the groups are not known. */
  rankLabels?: readonly string[] | null;
}) {
  const slots = draft.qualRoutes ?? [];
  const afterGroups = draft.standingsKind === 'groups';
  const name = standingsSourceName(draft.standingsKind, draft.qualTable);
  return (
    <div>
      <div className='flex flex-wrap items-center gap-3'>
        <b>{name}</b>
        <span className='text-sm text-muted'>
          {afterGroups
            ? 'Where each rank of the group exit goes: every group\'s winner first, then the runners-up, and so on. A rank left as "out" is eliminated when the groups end.'
            : `Where each final standing goes. Rank 1 is the top of the table; a rank left as "out" is eliminated when ${QUAL_TABLE_END[draft.qualTable ?? 'qualification']} ends.`}
        </span>
      </div>
      {afterGroups ? (
        <p className='mt-2 text-sm' data-testid='rank-labels'>
          {rankLabels === undefined || rankLabels === null
            ? 'Load a roster to see the groups.'
            : rankLabels.length === 0
              ? 'Route a rank to see what each one is.'
              : describeRankLabels(rankLabels)}
        </p>
      ) : null}
      {actions ? (
        <SelectionToolbar
          actions={actions}
          destinations={draft.rounds}
          mirror={false}
          pickedCount={picked.size}
          showMirror={false}
        />
      ) : null}
      <SlotGrid
        draft={draft}
        name={name}
        slotTitles={rankLabels ?? undefined}
        onPickSlot={actions?.onPickSlot}
        onSetWins={actions?.onSetWins}
        sourceLabel={QUAL_LABEL}
        picked={picked}
        room={0}
        slots={slots}
        summarizeOut={false}
      />
      {actions?.onAddRanks ? (
        <Button className='mt-3' onClick={actions.onAddRanks} size='sm'>
          + Add ranks
        </Button>
      ) : null}
    </div>
  );
}

function RoundSummary({
  round,
  columns,
  finalsMatch,
  onSetMatch,
}: {
  round: WaterfallDraftRound;
  columns?: RoundColumnInfo;
  finalsMatch?: WaterfallMatch;
  /** Given for a round in play: its match format can still change; a finished round shows it disabled. */
  onSetMatch?: (match: WaterfallMatch | null) => void;
}) {
  return (
    <div className='flex flex-wrap items-center gap-3'>
      <b>{round.label}</b>
      <span className='text-sm text-muted'>
        {roomSizesSummary(round.roomSizes)}
        {round.isFinal ? ' · Final' : ''}
      </span>
      {columns ? <ColumnField info={columns} round={round} /> : null}
      <MatchField finalsMatch={finalsMatch} onSetMatch={onSetMatch} round={round} />
    </div>
  );
}

export function WaterfallRoundEditor({
  draft,
  round,
  incomingPlayers,
  picked,
  mirror,
  actions,
  locked,
  columns,
  finalsMatch,
  matchEditable,
}: {
  draft: WaterfallDraft;
  round: WaterfallDraftRound;
  incomingPlayers: number;
  picked: ReadonlySet<string>;
  mirror: boolean;
  /** Omitted for a read-only editor: no control that changes anything is rendered. */
  actions?: RoundEditorActions;
  /** This round already started: its own routing is still editable, but rename/resize/remove/Final-toggle aren't. */
  locked?: boolean;
  /** The Column select's numbers; omitted when the tournament's rounds aren't played in columns. */
  columns?: RoundColumnInfo;
  /** The Finals format, shown on the Final's default Match option. */
  finalsMatch?: WaterfallMatch;
  /** This round is in play: its Match select works though the round is locked. */
  matchEditable?: boolean;
}) {
  // Only where the advice can be followed: a round that can still change, whose rooms share arrivals, in a
  // tournament played in columns.
  const showsSeatingHelp = Boolean(actions && columns) && !locked && !round.isFinal && roomCountOf(round) > 1;
  return (
    <div>
      {actions && !locked ? (
        <RoundSettings
          actions={actions}
          columns={columns}
          finalsMatch={finalsMatch}
          key={`${round.label}-${round.roomSizes.join('+')}`}
          round={round}
        />
      ) : (
        <RoundSummary
          columns={columns}
          finalsMatch={finalsMatch}
          onSetMatch={actions && matchEditable ? actions.onSetMatch : undefined}
          round={round}
        />
      )}
      {showsSeatingHelp ? (
        <p className='mt-2 text-sm text-muted'>
          Players who arrive here are spread evenly over the rooms. To send places to a given room, make each
          room its own round in the same column.
        </p>
      ) : null}
      {round.isFinal ? (
        <div className='mt-3 rounded-lg bg-surface-low p-4'>
          <b>Final</b>
          <p className='mt-1 text-sm text-muted'>
            Nothing routes out of the Final. It receives {incomingPlayers} of the {seatsOf(round)} players it
            needs.
          </p>
        </div>
      ) : (
        <>
          {actions ? (
            <SelectionToolbar
              actions={actions}
              destinations={draft.rounds.filter((candidate) => candidate.label !== round.label)}
              mirror={mirror}
              pickedCount={picked.size}
              showMirror
            />
          ) : null}
          <WaterfallBestField draft={draft} onSetBest={actions?.onSetBest} round={round} />
          <p className='mt-3 text-sm text-muted'>A rank left as "out" is eliminated.</p>
          {Array.from({ length: roomCountOf(round) }, (_, room) => (
            <RoomSlots
              draft={draft}
              key={room}
              onPickSlot={actions?.onPickSlot}
              onSetWins={actions?.onSetWins}
              picked={picked}
              room={room}
              round={round}
            />
          ))}
        </>
      )}
    </div>
  );
}
