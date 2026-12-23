import { useState } from 'react';
import { getGameFormat } from '../../../domain/tournament/formats';
import { resetRoster } from '../../../domain/tournament/tournament-resets';
import { reloadRosterBeforeStart } from '../../../domain/tournament/pre-start-edits';
import { parseTypedRoster, rosterBoxTexts } from '../../../domain/tournament/roster-box';
import { rosterFitsFormat, rosterKeys, typedRosterProblem } from '../../../domain/tournament/roster';
import type { TournamentState } from '../../../domain/tournament/types';
import { Button, ButtonRow, SectionPanel, Textarea } from '../../../components/ui';
import { EditAnywayButton } from '../../presence/EditAnywayButton';
import { PresenceField } from '../../presence/PresenceField';
import { useTextLock } from '../../presence/useTextLock';
import { useTournamentApp } from '../../tournament/TournamentProvider';
import { plural } from './plural';
import {
  CANCELLED_LOAD_STATUS,
  clearConfirmation,
  rosterLoadStatus,
  scheduleReloadStatus,
  skippedStatus,
} from './roster-status';
import { useSetupChange, useSetupUpdate } from './useSetupChange';
import { useSetupNumbering } from './useWaterfallNumbering';

/** The header count of the roster: "37 players · 2 reserves", or a nudge while none is loaded. */
function rosterCount(state: TournamentState, unit: string): string {
  if (state.confirmedCount === null) return 'No roster loaded yet';
  const reserves = state.reserves.length;
  return `${state.confirmedCount} ${unit}${reserves ? ` · ${plural(reserves, 'reserve')}` : ''}`;
}

/** The roster, reserves and individual reserves as typed, and the buttons that load or clear them. */
export function RosterPanel({ onLoaded }: { onLoaded: () => void }) {
  const { state, setup, runtime, updateState } = useTournamentApp();
  const change = useSetupChange();
  const updateSetup = useSetupUpdate();
  const numbering = useSetupNumbering();
  const [status, setStatus] = useState('');
  const rosterLock = useTextLock('cfg-roster');
  const reservesLock = useTextLock('cfg-reserves');
  const individualsLock = useTextLock('cfg-reserve-individuals');
  const format = getGameFormat(setup.gameFormat);
  const teamSize = format?.teamSize;
  const unit = teamSize ? 'teams' : 'players';
  const staleFormat = state.confirmedCount !== null && !rosterFitsFormat(state, setup.gameFormat);

  /**
   * Stores the typed roster, compared with the roster in use; before the start a schedule already generated is redone
   * for it, or, after a confirmation, cleared (Cancel loads nothing and leaves the boxes as typed). The boxes are then
   * rewritten from the stored roster, so they show the roster in use.
   */
  function applyRoster(typed: Pick<TournamentState, 'players' | 'reserves' | 'reserveIndividuals'>): string {
    let edit = reloadRosterBeforeStart(state, setup.gameFormat, typed, runtime);
    if (edit.confirmClear) {
      if (!window.confirm(clearConfirmation(edit.confirmClear))) return CANCELLED_LOAD_STATUS;
      edit = reloadRosterBeforeStart(state, setup.gameFormat, typed, runtime, { allowClear: true });
    }
    const stored = edit.state;
    const changed = stored !== state;
    if (changed) {
      updateState(stored);
      numbering?.renumberForRoster(rosterKeys(stored.players).length);
    }
    updateSetup((current) => ({ ...current, ...rosterBoxTexts(stored) }));
    return (
      rosterLoadStatus(
        stored.players.length,
        stored.reserves.length,
        teamSize ? stored.reserveIndividuals.length : undefined,
      ) +
      (changed ? scheduleReloadStatus(state.rounds.length > 0, edit.redrawRefusal) : ' · nothing changed') +
      skippedStatus(edit.skipped ?? [])
    );
  }

  function loadRoster() {
    if (!format) return;
    const typed = parseTypedRoster(setup, teamSize, runtime.ids);
    const problem = typedRosterProblem([...typed.players, ...typed.reserves], typed.reserveIndividuals);
    if (problem) {
      window.alert(problem);
      return;
    }
    setStatus(applyRoster(typed));
    onLoaded();
  }

  return (
    <SectionPanel
      hint={
        staleFormat ? (
          <span className='text-warning'>Game format changed — load the roster again</span>
        ) : (
          rosterCount(state, unit)
        )
      }
      title='ROSTER'
    >
      <PresenceField
        className='mb-0'
        htmlFor='cfg-roster'
        label={`Roster — registered ${unit}, one per line`}
        labelAction={rosterLock.lockedBy ? <EditAnywayButton lock={rosterLock} /> : null}
      >
        <Textarea
          id='cfg-roster'
          className='min-h-40'
          value={setup.roster}
          disabled={Boolean(rosterLock.lockedBy)}
          onFocus={rosterLock.onFocus}
          onBlur={rosterLock.onBlur}
          onChange={(e) => change('roster', e.target.value)}
          placeholder={
            teamSize
              ? `Team Rocket, ${Array.from({ length: teamSize }, (_, i) => `Player${i + 1}`).join(', ')}`
              : 'Harald\nLagtop\nArisu\n...'
          }
        />
      </PresenceField>
      <PresenceField
        className='mb-0'
        htmlFor='cfg-reserves'
        label='Reserves — one per line'
        labelAction={reservesLock.lockedBy ? <EditAnywayButton lock={reservesLock} /> : null}
      >
        <Textarea
          id='cfg-reserves'
          className='min-h-15'
          value={setup.reserves}
          disabled={Boolean(reservesLock.lockedBy)}
          onFocus={reservesLock.onFocus}
          onBlur={reservesLock.onBlur}
          onChange={(e) => change('reserves', e.target.value)}
        />
      </PresenceField>
      {teamSize ? (
        <PresenceField
          className='mb-0'
          htmlFor='cfg-reserve-individuals'
          label='Individual reserves — substitutes for one member'
          labelAction={individualsLock.lockedBy ? <EditAnywayButton lock={individualsLock} /> : null}
        >
          <Textarea
            id='cfg-reserve-individuals'
            className='min-h-15'
            value={setup.reserveIndividuals}
            disabled={Boolean(individualsLock.lockedBy)}
            onFocus={individualsLock.onFocus}
            onBlur={individualsLock.onBlur}
            onChange={(e) => change('reserveIndividuals', e.target.value)}
          />
        </PresenceField>
      ) : null}
      <ButtonRow>
        <Button onClick={loadRoster}>Load roster & reserves</Button>
        <Button
          variant='danger'
          disabled={!state.players.length && !state.reserves.length}
          onClick={() => {
            if (
              window.confirm(
                'Clear the registered roster? This removes all players/teams and reserves, and any generated schedule. Tournament settings (format, schedule logic, etc.) are kept.',
              )
            ) {
              updateState(resetRoster(state));
              numbering?.renumberForRoster(0);
            }
          }}
        >
          ↺ Clear roster
        </Button>
        <span className='self-center text-xs text-muted'>{status}</span>
      </ButtonRow>
    </SectionPanel>
  );
}
