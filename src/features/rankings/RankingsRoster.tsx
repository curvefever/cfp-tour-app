import { useState, type ReactNode } from 'react';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { getGameFormat } from '../../domain/tournament/formats';
import {
  addReserveIndividual,
  removeReserveIndividual,
  reserveIndividualRefusal,
} from '../../domain/tournament/member-swaps';
import { swapWindowOpen } from '../../domain/tournament/unit-swaps';
import { returnUnit, type ReturnRefusal, type ReturnResult } from '../../domain/tournament/unit-return';
import {
  addReserveUnit,
  addWalkUpIndividual,
  addWalkUpTeam,
  removeReserveUnit,
  type ReserveAddOptions,
  type ReserveAddResult,
} from '../../domain/tournament/reserves';
import { removeRosterUnit } from '../../domain/tournament/unit-removal';
import { renameIndividual, updateTeam } from '../../domain/tournament/roster-edits';
import { removeUnitBeforeStart, undoRemovalBeforeStart } from '../../domain/tournament/pre-start-edits';
import { canUndoRemoval, undoRemoval } from '../../domain/tournament/removal-undo';
import {
  findUnit,
  isDisplayNameTaken,
  isWithdrawnName,
  rosterKeys,
  teamNames,
  unitDisplay,
  unstorableNamesMessage,
  withdrawnNameMessage,
} from '../../domain/tournament/roster';
import { getDefenderIndex } from '../../domain/tournament/scoring';
import type { TournamentState, TournamentTeam, WithdrawnUnit } from '../../domain/tournament/types';
import { TournamentUnit } from '../../components/tournament/TournamentUnit';
import { destinationLabel } from '../tournament/components/exit-text';
import { Button, Input, cn } from '../../components/ui';
import { useRosterApp } from './useRosterApp';
import type { useTournamentApp } from '../tournament/TournamentProvider';
import { refuseUnstorableNames } from '../tournament/unstorable-names';
import { ConfirmToggle, TeamConfirmationLabel } from './ConfirmToggle';
import {
  canRestore,
  missedGroupMatchesText,
  returnConfirmText,
  returnQuestionText,
  returnRefusalText,
  undoHint,
} from './left-units';
import {
  confirmationCountText,
  confirmationView,
  type ConfirmationView,
} from '../tournament/components/confirmation-view';
import { naturalByLabel } from './ranking-order';
import { benchedMessage, reserveAddHint } from './reserve-hint';
import { TeamMemberRow, VacantSlot } from './TeamSlots';
import { ToolIconButton, ToolPanel, ToolRow } from './ToolPanel';
import { CHIP_BUTTON, ICON_BUTTON } from './tool-buttons';
import { noMembersMessage, parseWalkUpTeam, teamLinePlaceholder } from './walk-up-team';
import type { DragSource } from './roster-drop';
import { DropRefusal, DropZone, useDragSource } from './RosterDrag';
import { UnitSwapBox } from './UnitSwapBox';
import { nextColumnStart, roundInPlayOf } from '../../domain/tournament/round-columns';

/**
 * The confirm a reserve add can ask for, with the option that answers it; null when the add needs none. A unit that
 * comes back (`returning`) is told its earlier results are kept.
 */
function reserveConfirmation(
  state: TournamentState,
  label: string,
  result: ReserveAddResult | ReturnResult,
  returning: boolean,
): { text: string; options: ReserveAddOptions } | null {
  if (result.status === 'confirm-over-cap') {
    return {
      text: `All rooms are full. Adding this reserve will create an over-cap room. Proceed?`,
      options: { allowOverCap: true },
    };
  }
  if (result.status !== 'confirm-late-join') return null;
  if (returning) {
    return {
      text: returnConfirmText(state, label, result.missedRounds, result.missedMatches),
      options: { allowLateJoin: true },
    };
  }
  const joinsFrom = destinationLabel(nextColumnStart(state), bracketRoundLabels(state));
  const misses =
    result.missedMatches === undefined
      ? `misses ${result.missedRounds} qualifying rounds, which count as 0 points`
      : missedGroupMatchesText(result.missedMatches);
  return {
    text: `"${label}" joins from ${joinsFrom} and ${misses}. Add anyway?`,
    options: { allowLateJoin: true },
  };
}

const isTeamFormat = (state: TournamentState) => Boolean(getGameFormat(state.gameFormat)?.teamSize);

/** What a team format adds to a closed or refused reserve add: one player of a team can be replaced at any time. */
const PLAYER_SWAP_NOTE = (state: TournamentState) =>
  isTeamFormat(state)
    ? ' To replace one player of a team, use ⇄ on that player in Manage Teams at any time.'
    : '';

/** What the organiser reads when a unit can't come back: one for every unit, or one for this unit alone. */
function refusalMessage(label: string, refusal: ReturnRefusal): string {
  const text = returnRefusalText(refusal);
  return text.startsWith('No one') ? text : `"${label}" ${text}`;
}

function handleReserveResult(
  state: TournamentState,
  label: string,
  result: ReserveAddResult | ReturnResult,
  retry: (options: ReserveAddOptions) => ReserveAddResult | ReturnResult,
  apply: (state: TournamentState) => void,
  { names = [label], returning = false }: { names?: string[]; returning?: boolean } = {},
) {
  if (result.status === 'refused') {
    window.alert(refusalMessage(label, result.refusal));
    return;
  }
  if (result.status === 'added') return apply(result.state);
  if (result.status === 'benched') {
    apply(result.state);
    window.alert(benchedMessage(state, result.reason));
    return;
  }
  const confirmation = reserveConfirmation(state, label, result, returning);
  if (confirmation) {
    if (window.confirm(confirmation.text)) {
      const retried = retry(confirmation.options);
      if (retried.status === 'added') apply(retried.state);
    }
    return;
  }
  if (result.status !== 'blocked') return;
  if (result.reason === 'generation' || result.reason === 'duplicate-player') {
    window.alert(result.message);
    return;
  }
  const messages = {
    closed: `Reserve window has closed — eliminations have begun.${PLAYER_SWAP_NOTE(state)}`,
    'group-stage': `Reserves can't be added now — no group has a resting unit in the rounds left, so every group plays every round. To replace an absentee with a reserve, use ⇄ Swap in ${isTeamFormat(state) ? 'Manage Teams' : 'Manage Players'} until the first elimination.${PLAYER_SWAP_NOTE(state)}`,
    'waterfall-bracket': `${isTeamFormat(state) ? 'Teams' : 'Players'} can't be added to a custom bracket without a pooling phase — its routing is built for the exact entrant count. To replace an absentee, use ⇄ Swap until the first elimination.${PLAYER_SWAP_NOTE(state)}`,
    'strict-room':
      'Can\'t add — with "None" as the odd-count strategy every pooling round must pair everyone, and one more would leave a unit out.',
    'room-cap': "Can't add this reserve — it would push a future round over the game's hard room cap.",
    'duplicate-name': isTeamFormat(state)
      ? `A team called "${label}" is already registered — pick a different name.`
      : 'A player with that name is already registered — pick a different name.',
    'withdrawn-name': withdrawnNameMessage(label, canRestore(state, label.trim())),
    'no-members': noMembersMessage(label),
    'unstorable-name': unstorableNamesMessage(names),
  };
  window.alert(messages[result.reason]);
}

type RosterApp = Pick<ReturnType<typeof useTournamentApp>, 'runtime' | 'updateState'>;

/**
 * Brings a unit that left back under its own name (the ＋ Bring back button, or the yes of a typed name). Rounds it
 * missed count 0, so a unit that misses two or more asks first; a refusal is said in an alert and changes nothing.
 */
export function bringBackUnit(state: TournamentState, unit: { name: string; label: string }, app: RosterApp) {
  handleReserveResult(
    state,
    unit.label,
    returnUnit(state, unit.name, {}, app.runtime),
    (options) => returnUnit(state, unit.name, options, app.runtime),
    app.updateState,
    { returning: true },
  );
}

/**
 * Takes a removal back exactly as it was (the unit keeps its seat and scores). Before Confirm & Start the draw is
 * redone for the larger roster; when it can't be, nothing changes and the organiser is told why.
 */
export function undoRemovedUnit(
  state: TournamentState,
  unit: { name: string; label: string },
  app: RosterApp,
) {
  if (state.started) {
    app.updateState((current) => undoRemoval(current, unit.name));
    return;
  }
  const { state: next, redrawRefusal } = undoRemovalBeforeStart(state, unit.name, app.runtime);
  if (next === state) {
    window.alert(
      `"${unit.label}" could not be put back: ${redrawRefusal ?? 'the removal can no longer be undone.'}`,
    );
    return;
  }
  app.updateState(next);
}

/** What a yes to a typed name does, as the unit's row would: the undo while it can be undone, else the return. */
function restoreUnit(state: TournamentState, unit: { name: string; label: string }, app: RosterApp) {
  if (canUndoRemoval(state, unit.name)) undoRemovedUnit(state, unit, app);
  else bringBackUnit(state, unit, app);
}

/** The unit that left which a typed name is (a player by name, a team by team name) and that can be put back now. */
function returnableNamed(state: TournamentState, typed: string, isTeam: boolean): WithdrawnUnit | undefined {
  const text = typed.trim();
  const unit = [...state.withdrawnUnits].reverse().find((left) => (isTeam ? left.label : left.name) === text);
  return unit && canRestore(state, unit.name) ? unit : undefined;
}

const SWAPS_CLOSED_TITLE = 'Swaps closed — eliminations have started';
const TEAM_SWAPS_CLOSED_NOTE =
  'Team swaps closed — eliminations have started (a player can still be swapped)';

/** What the Reserves panel says once eliminations have started: the window is closed; the waiting list stays visible. */
function ClosedReserves({ state }: { state: TournamentState }) {
  const format = getGameFormat(state.gameFormat);
  const waiting = rosterKeys(state.reserves).map((key) => unitDisplay(state, key).label);
  return (
    <>
      <div className='text-sm text-danger'>Reserve window closed — eliminations have started.</div>
      {format?.teamSize ? (
        <Input
          aria-label='A new team: name and players'
          disabled
          placeholder={teamLinePlaceholder(format.teamSize)}
          type='text'
        />
      ) : (
        <Input
          aria-label='Name of a new or walk-up player'
          disabled
          placeholder='Name of a new/walk-up player'
          type='text'
        />
      )}
      {waiting.length ? (
        <div className='text-sm text-cfp-text-soft'>Waiting: {waiting.join(', ')}</div>
      ) : null}
    </>
  );
}

type UpdateState = (updater: (current: TournamentState) => TournamentState) => void;

function renamePlayer(state: TournamentState, name: string, apply: UpdateState) {
  const value = window.prompt(`Rename "${name}" to:`, name);
  if (value === null || !value.trim() || value.trim() === name) return;
  if (refuseUnstorableNames([value])) return;
  if (isDisplayNameTaken(state, value, [name])) {
    window.alert(`"${value.trim()}" is already registered — pick a different name.`);
    return;
  }
  if (isWithdrawnName(state, value)) {
    window.alert(withdrawnNameMessage(value, canRestore(state, value.trim())));
    return;
  }
  apply((current) => renameIndividual(current, name, value));
}

/**
 * Removes a unit from the roster. Before Confirm & Start the roster count follows and, with a schedule
 * drawn, the draw is redone for the smaller roster. When it can't be, the organiser is asked first: OK
 * removes the unit and clears the schedule (to generate again), Cancel changes nothing.
 */
function removeUnit(state: TournamentState, key: string, label: string, app: RosterApp) {
  if (state.started) {
    app.updateState((current) => removeRosterUnit(current, key));
    return;
  }
  let edit = removeUnitBeforeStart(state, key, app.runtime);
  if (edit.confirmClear) {
    const ok = window.confirm(
      `Removing "${label}" means the schedule can't be redone: ${edit.confirmClear} The drawn schedule will be cleared, and you change Setup and Generate again. Remove and clear the schedule?`,
    );
    if (!ok) return;
    edit = removeUnitBeforeStart(state, key, app.runtime, { allowClear: true });
  }
  app.updateState(edit.state);
  if (edit.scheduleCleared) {
    window.alert(
      `Removed "${label}". The schedule was cleared: ${edit.redrawRefusal} Change the settings in Setup and click Generate again.`,
    );
  }
}

export function removePlayer(state: TournamentState, name: string, app: RosterApp) {
  if (window.confirm(`Remove "${name}" from the tournament? ${undoHint(state)}`))
    removeUnit(state, name, name, app);
}

/**
 * Removes a team after a confirmation. It is never refused: the strict odd-count setting governs generation only, so
 * a room of the round in play that loses a team plays short, as it does for a player.
 */
export function removeTeamUnit(state: TournamentState, team: TournamentTeam, app: RosterApp) {
  if (window.confirm(`Remove team "${team.teamName}" from the tournament? ${undoHint(state)}`))
    removeUnit(state, team.teamId, team.teamName, app);
}

const RESERVE_CHIP =
  'flex items-center gap-2 rounded-full border border-surface-hover bg-surface-low px-3 py-1 text-xs';

/** A reserve chip a reserve can be dragged by (the grip ⠿): onto a player, a team, a member or a vacant slot. */
function DraggableChip({
  children,
  label,
  source,
}: {
  children: ReactNode;
  label: string;
  source: DragSource;
}) {
  const drag = useDragSource(source, label);
  return (
    <div className={cn(RESERVE_CHIP, 'cursor-grab')} {...drag}>
      <span aria-hidden className='text-muted'>
        ⠿
      </span>
      {children}
    </div>
  );
}

/** A reserve chip's name: an individual with their toggle, or a team behind its dot with each member and their toggle. */
function ReserveChipName({
  confirmations,
  name,
  state,
}: {
  confirmations: ConfirmationView;
  name: string;
  state: TournamentState;
}) {
  const reserve = findUnit(state.reserves, name);
  const team = typeof reserve === 'object' ? reserve : undefined;
  if (!team)
    return (
      <>
        <TournamentUnit state={state} name={name} />
        <ConfirmToggle mark={confirmations.toggle(name)} name={name} size='chip' />
      </>
    );
  return (
    <>
      <TeamConfirmationLabel confirmation={confirmations.team(team)}>
        <strong>{team.teamName}</strong>
      </TeamConfirmationLabel>
      {team.members.map((member) =>
        member ? (
          <span className='flex items-center gap-1' key={member.name}>
            {member.name}
            <ConfirmToggle mark={confirmations.toggle(member.name)} name={member.name} size='chip' />
          </span>
        ) : null,
      )}
    </>
  );
}

/**
 * The individual reserves of a team format, open at any time (before the start, in every round): each with its
 * confirmation toggle and a ✕, and a field to add one. They fill a vacant slot or replace a member (⇄ on the member).
 */
function ReserveIndividuals({
  confirmations,
  state,
}: {
  confirmations: ConfirmationView;
  state: TournamentState;
}) {
  const app = useRosterApp();
  const [name, setName] = useState('');
  const add = () => {
    if (!name.trim()) return;
    const refusal = reserveIndividualRefusal(state, { name });
    if (refusal) {
      window.alert(refusal);
      return;
    }
    app.updateState((current) => addReserveIndividual(current, { name }));
    setName('');
  };
  return (
    <div className='flex flex-col gap-2'>
      <div className='flex items-center gap-2'>
        <Input
          aria-label='Name of a new individual reserve'
          className='min-w-0 flex-1'
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') add();
          }}
          placeholder='Player name'
          type='text'
          value={name}
        />
        <Button className='shrink-0 whitespace-nowrap' onClick={add} size='sm' variant='warning'>
          ＋ Add individual reserve
        </Button>
      </div>
      <div aria-label='Individual reserves' className='flex flex-wrap gap-2' role='group'>
        <span className='self-center text-xs text-muted'>Individual reserves</span>
        {state.reserveIndividuals.map((member, index) => (
          <DraggableChip
            key={`${member.name}-${index}`}
            label={member.name}
            source={{ kind: 'reserve-individual', index }}
          >
            {member.name}
            <ConfirmToggle mark={confirmations.toggle(member.name)} name={member.name} size='chip' />
            <Button
              aria-label={`Remove ${member.name} from the individual reserves`}
              className={cn(CHIP_BUTTON, 'text-warning')}
              onClick={() => app.updateState((current) => removeReserveIndividual(current, index))}
              size='sm'
              variant='ghost'
            >
              ✕
            </Button>
          </DraggableChip>
        ))}
      </div>
      <div className='text-xs text-muted'>
        An individual reserve fills a vacant slot or takes a player's place (⇄ on the player in Manage Teams),
        at any time. A player who is swapped out joins the individual reserves.
      </div>
    </div>
  );
}

export function ReservePanel({ state }: { state: TournamentState }) {
  const app = useRosterApp();
  const [walkup, setWalkup] = useState('');
  const format = getGameFormat(state.gameFormat);
  const keys = state.reserves.map((entry) => (typeof entry === 'string' ? entry : entry.teamId));
  const confirmations = confirmationView(state);
  const chipSource = (key: string): DragSource =>
    format?.teamSize ? { kind: 'reserve-team', teamId: key } : { kind: 'reserve-player', name: key };
  const add = (key: string) =>
    handleReserveResult(
      state,
      unitDisplay(state, key).label,
      addReserveUnit(state, key, {}, app.runtime),
      (options) => addReserveUnit(state, key, options, app.runtime),
      app.updateState,
    );
  /** True when the typed name is one of a unit that left and the organiser chose to bring it back instead. */
  const answeredReturn = (unit: WithdrawnUnit | undefined, isTeam: boolean) => {
    if (!unit || !window.confirm(returnQuestionText(state, unit, isTeam))) return false;
    restoreUnit(state, unit, app);
    return true;
  };
  const addWalkUp = () => {
    const left = returnableNamed(state, walkup, false);
    if (left) {
      if (answeredReturn(left, false)) setWalkup('');
      return;
    }
    handleReserveResult(
      state,
      walkup.trim(),
      addWalkUpIndividual(state, walkup, {}, app.runtime),
      (options) => addWalkUpIndividual(state, walkup, options, app.runtime),
      app.updateState,
    );
    setWalkup('');
  };
  const addWalkUpTeamLine = () => {
    const parsed = parseWalkUpTeam(walkup, format?.teamSize ?? 0, app.runtime.ids);
    if (parsed.status === 'empty') return;
    if (parsed.status === 'no-members') {
      window.alert(parsed.message);
      return;
    }
    const { team } = parsed;
    if (answeredReturn(returnableNamed(state, team.teamName, true), true)) {
      setWalkup('');
      return;
    }
    handleReserveResult(
      state,
      team.teamName,
      addWalkUpTeam(state, team, {}, app.runtime),
      (options) => addWalkUpTeam(state, team, options, app.runtime),
      app.updateState,
      { names: teamNames(team) },
    );
    setWalkup('');
  };
  return (
    <ToolPanel title='Reserves'>
      <div className='flex flex-col gap-2.5 px-4.5 py-3.5'>
        {!state.reserveOpen ? (
          <ClosedReserves state={state} />
        ) : (
          <>
            <div className='flex items-center gap-2'>
              <Input
                aria-label={format?.teamSize ? 'A new team: name and players' : undefined}
                className='min-w-0 flex-1'
                type='text'
                placeholder={
                  format?.teamSize ? teamLinePlaceholder(format.teamSize) : 'Name of a new/walk-up player'
                }
                value={walkup}
                onChange={(event) => setWalkup(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') (format?.teamSize ? addWalkUpTeamLine : addWalkUp)();
                }}
              />
              <Button
                className='shrink-0 whitespace-nowrap'
                size='sm'
                variant='warning'
                onClick={format?.teamSize ? addWalkUpTeamLine : addWalkUp}
              >
                {format?.teamSize ? '＋ Add new team' : '＋ Add new player'}
              </Button>
            </div>
            <div className='my-2.5 flex flex-wrap gap-2'>
              {keys.map((key) => (
                <DraggableChip key={key} label={key} source={chipSource(key)}>
                  <ReserveChipName confirmations={confirmations} name={key} state={state} />
                  <Button
                    aria-label={`Add ${key}`}
                    className={cn(CHIP_BUTTON, 'text-warning')}
                    onClick={() => add(key)}
                    size='sm'
                    variant='ghost'
                  >
                    ＋
                  </Button>
                  <Button
                    aria-label={`Remove ${key}`}
                    className={cn(CHIP_BUTTON, 'text-warning')}
                    onClick={() => app.updateState((current) => removeReserveUnit(current, key))}
                    size='sm'
                    variant='ghost'
                  >
                    ✕
                  </Button>
                </DraggableChip>
              ))}
            </div>
            <div className='mt-1 text-xs text-muted'>
              {keys.length
                ? reserveAddHint(state)
                : `No ${format?.teamSize ? 'reserve teams' : 'reserves'} on the bench.`}
            </div>
          </>
        )}
        {format?.teamSize ? <ReserveIndividuals confirmations={confirmations} state={state} /> : null}
      </div>
    </ToolPanel>
  );
}

/** A player of MANAGE PLAYERS: its tools, the ⇄ box under it and the drop of a waiting reserve on it. */
function PlayerRow({
  confirmations,
  name,
  state,
  swapsOpen,
}: {
  confirmations: ConfirmationView;
  name: string;
  state: TournamentState;
  swapsOpen: boolean;
}) {
  const app = useRosterApp();
  const [swapping, setSwapping] = useState(false);
  return (
    <DropZone className='break-inside-avoid' state={state} target={{ kind: 'player', name }}>
      <ToolRow
        controls={
          <>
            <ConfirmToggle mark={confirmations.toggle(name)} name={name} />
            <ToolIconButton
              glyph='✎'
              label={`Rename ${name}`}
              onClick={() => renamePlayer(state, name, app.updateState)}
              title='Rename'
            />
            <ToolIconButton
              disabled={!swapsOpen}
              glyph='⇄'
              label={`Swap ${name}`}
              onClick={() => setSwapping((open) => !open)}
              title={swapsOpen ? 'Swap' : SWAPS_CLOSED_TITLE}
            />
            <ToolIconButton
              danger
              glyph='✕'
              label={`Remove ${name}`}
              onClick={() => removePlayer(state, name, app)}
              title='Remove'
            />
          </>
        }
      >
        {name}
      </ToolRow>
      {swapping ? (
        <div className='border-b border-surface-hover px-4.5 py-2'>
          <UnitSwapBox onClose={() => setSwapping(false)} state={state} unit={name} />
        </div>
      ) : null}
    </DropZone>
  );
}

/** A team of MANAGE TEAMS: its tools, the ⇄ box, its member rows and vacant slots, and the drop of a reserve team on it. */
function TeamCard({
  confirmations,
  state,
  swapsOpen,
  team,
  teamSize,
}: {
  confirmations: ConfirmationView;
  state: TournamentState;
  swapsOpen: boolean;
  team: TournamentTeam;
  teamSize: number;
}) {
  const app = useRosterApp();
  const [swapping, setSwapping] = useState(false);
  const defender = getDefenderIndex(state, team.teamId, roundInPlayOf(state, team.teamId));
  return (
    <DropZone
      className='flex min-w-0 flex-col items-stretch gap-2 rounded-[5px] border border-surface-hover bg-surface-low px-3 py-2'
      state={state}
      target={{ kind: 'team', teamId: team.teamId }}
    >
      <div className='flex items-center justify-between gap-2'>
        <TeamConfirmationLabel
          absent={confirmations.teamAbsent(team)}
          confirmation={confirmations.team(team)}
          team={team}
        >
          <strong>{team.teamName}</strong>
        </TeamConfirmationLabel>
        <span className='flex gap-1'>
          <Button
            aria-label={`Rename team ${team.teamName}`}
            className={ICON_BUTTON}
            size='sm'
            title='Rename team'
            onClick={() => {
              const value = window.prompt(`Rename team "${team.teamName}" to:`, team.teamName);
              if (!value?.trim()) return;
              if (refuseUnstorableNames([value])) return;
              if (isDisplayNameTaken(state, value, [team.teamId])) {
                window.alert(
                  `A team called "${value.trim()}" is already registered — pick a different name.`,
                );
                return;
              }
              app.updateState((current) =>
                updateTeam(current, team.teamId, (entry) => ({ ...entry, teamName: value.trim() })),
              );
            }}
          >
            ✎
          </Button>
          <Button
            aria-expanded={swapping}
            aria-label={`Swap team ${team.teamName}`}
            className={ICON_BUTTON}
            size='sm'
            disabled={!swapsOpen}
            title={swapsOpen ? 'Swap team' : SWAPS_CLOSED_TITLE}
            onClick={() => setSwapping((open) => !open)}
          >
            ⇄
          </Button>
          <Button
            aria-label={`Remove team ${team.teamName}`}
            className={ICON_BUTTON}
            size='sm'
            title='Remove team'
            variant='danger'
            onClick={() => removeTeamUnit(state, team, app)}
          >
            ✕
          </Button>
        </span>
      </div>
      {swapping ? <UnitSwapBox onClose={() => setSwapping(false)} state={state} unit={team} /> : null}
      {Array.from({ length: teamSize }, (_, memberIndex) => {
        const member = team.members[memberIndex];
        return member ? (
          <TeamMemberRow
            confirmations={confirmations}
            defender={defender}
            key={memberIndex}
            member={member}
            memberIndex={memberIndex}
            state={state}
            team={team}
          />
        ) : (
          <VacantSlot key={memberIndex} memberIndex={memberIndex} state={state} team={team} />
        );
      })}
    </DropZone>
  );
}

export function ManageRoster({ state }: { state: TournamentState }) {
  const format = getGameFormat(state.gameFormat);
  if (!state.players.length) return null;
  const swapsOpen = swapWindowOpen(state);
  const confirmations = confirmationView(state);
  const count = confirmationCountText(confirmations.summary);
  if (!format?.teamSize) {
    const names = naturalByLabel((state.players as string[]).map((name) => ({ label: name }))).map(
      (unit) => unit.label,
    );
    return (
      <ToolPanel
        className='flex-[2_1_520px]'
        count={count}
        note={swapsOpen ? null : SWAPS_CLOSED_TITLE}
        title='Manage players'
      >
        <DropRefusal />
        <div className='[columns:2_260px] gap-x-0'>
          {names.map((name) => (
            <PlayerRow
              confirmations={confirmations}
              key={name}
              name={name}
              state={state}
              swapsOpen={swapsOpen}
            />
          ))}
        </div>
      </ToolPanel>
    );
  }
  const teams = state.players as TournamentTeam[];
  const sortedTeams = naturalByLabel(teams.map((team) => ({ label: team.teamName, team }))).map(
    (unit) => unit.team,
  );
  return (
    <ToolPanel
      className='flex-[2_1_520px]'
      count={count}
      note={swapsOpen ? null : TEAM_SWAPS_CLOSED_NOTE}
      title='Manage teams'
    >
      <DropRefusal />
      <div className='grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2.5 p-3'>
        {sortedTeams.map((team) => (
          <TeamCard
            confirmations={confirmations}
            key={team.teamId}
            state={state}
            swapsOpen={swapsOpen}
            team={team}
            teamSize={format.teamSize ?? 0}
          />
        ))}
      </div>
    </ToolPanel>
  );
}
