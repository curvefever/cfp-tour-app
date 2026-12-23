import { useState } from 'react';
import { playerNameRefusal } from '../../domain/tournament/player-names';
import { renameTeamMember, setTeamDefender } from '../../domain/tournament/roster-edits';
import type { TeamMember, TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { Button } from '../../components/ui';
import { DropZone } from './RosterDrag';
import { applyAttempt, memberSwapAttempt, slotFillAttempt } from './roster-swaps';
import { SwapBox } from './SwapBox';
import { useRosterApp } from './useRosterApp';
import { refuseUnstorableNames } from '../tournament/unstorable-names';
import { ConfirmToggle } from './ConfirmToggle';
import { removeMemberWithNotice } from './member-removal-text';
import type { ConfirmationView } from '../tournament/components/confirmation-view';
import { ICON_BUTTON } from './tool-buttons';
import { DefenderShield, ShieldShape } from '../tournament/components/DefenderShield';

const SLOT_ROW = 'flex items-center justify-between gap-2 border-t border-surface-hover pt-1.5 text-xs';

const SLOT_PLACEHOLDER = "Player's name, or an individual reserve's name";

/** A vacant slot of a team: filled with a typed name or an individual reserve's name (or by dropping a reserve on it), at any time. */
export function VacantSlot({
  memberIndex,
  state,
  team,
}: {
  memberIndex: number;
  state: TournamentState;
  team: TournamentTeam;
}) {
  const app = useRosterApp();
  const [filling, setFilling] = useState(false);
  const label = `${team.teamName} slot ${memberIndex + 1}`;
  return (
    <DropZone state={state} target={{ kind: 'vacant', teamId: team.teamId, memberIndex }}>
      <div className={SLOT_ROW}>
        <span className='text-muted'>Vacant slot</span>
        <Button
          aria-expanded={filling}
          aria-label={`Fill ${label}`}
          className='shrink-0 whitespace-nowrap'
          onClick={() => setFilling((open) => !open)}
          size='sm'
          variant='warning'
        >
          ＋ Fill
        </Button>
      </div>
      {filling ? (
        <SwapBox
          label={label}
          onClose={() => setFilling(false)}
          placeholder={SLOT_PLACEHOLDER}
          submit={(text) =>
            applyAttempt(slotFillAttempt(state, team.teamId, memberIndex, text), app.updateState)
          }
        />
      ) : null}
    </DropZone>
  );
}

/**
 * A member of a team: confirmation, the defender mark and button, rename, ⇄ swap (any time: it picks the newcomer
 * among the individual reserves or a new name, and the member who goes out becomes an individual reserve) and remove.
 */
export function TeamMemberRow({
  confirmations,
  defender,
  member,
  memberIndex,
  state,
  team,
}: {
  confirmations: ConfirmationView;
  /** The team's defender slot in the round in play. */
  defender: number;
  member: TeamMember;
  memberIndex: number;
  state: TournamentState;
  team: TournamentTeam;
}) {
  const app = useRosterApp();
  const [swapping, setSwapping] = useState(false);
  const designated = state.gamemodeConfig.teamScoringRule === 'designated-player';
  return (
    <DropZone state={state} target={{ kind: 'member', teamId: team.teamId, memberIndex }}>
      <div className={SLOT_ROW}>
        <span>
          {member.name}
          {designated && defender === memberIndex ? (
            <>
              {' '}
              <DefenderShield /> Defender
            </>
          ) : null}
        </span>
        <span className='flex gap-1'>
          <ConfirmToggle mark={confirmations.toggle(member.name)} name={member.name} />
          {designated && defender !== memberIndex ? (
            <Button
              aria-label={`Make ${member.name} defender`}
              className={ICON_BUTTON}
              size='sm'
              title='Make defender'
              onClick={() => app.updateState((current) => setTeamDefender(current, team.teamId, memberIndex))}
            >
              <ShieldShape className='text-muted' />
            </Button>
          ) : null}
          <Button
            aria-label={`Rename ${member.name}`}
            className={ICON_BUTTON}
            size='sm'
            title='Rename member'
            onClick={() => {
              const value = window.prompt(`Rename "${member.name}" to:`, member.name)?.trim();
              if (!value || value === member.name || refuseUnstorableNames([value])) return;
              const refusal = playerNameRefusal(state, value);
              if (refusal) {
                window.alert(refusal);
                return;
              }
              app.updateState((current) => renameTeamMember(current, team.teamId, memberIndex, value));
            }}
          >
            ✎
          </Button>
          <Button
            aria-expanded={swapping}
            aria-label={`Swap ${member.name}`}
            className={ICON_BUTTON}
            size='sm'
            title='Swap member'
            onClick={() => setSwapping((open) => !open)}
          >
            ⇄
          </Button>
          <Button
            aria-label={`Remove ${member.name}`}
            className={ICON_BUTTON}
            size='sm'
            title='Remove member'
            variant='danger'
            onClick={() => {
              if (
                !window.confirm(
                  `Remove "${member.name}" from team "${team.teamName}"? This cannot be undone.`,
                )
              )
                return;
              const removed = removeMemberWithNotice(app.state, team.teamId, memberIndex);
              if ('refusal' in removed) {
                window.alert(removed.refusal);
                return;
              }
              app.updateState((current) => {
                const again = removeMemberWithNotice(current, team.teamId, memberIndex);
                return 'refusal' in again ? current : again.state;
              });
              if (removed.notice) window.alert(removed.notice);
            }}
          >
            ✕
          </Button>
        </span>
      </div>
      {swapping ? (
        <SwapBox
          label={`${team.teamName} · ${member.name}`}
          onClose={() => setSwapping(false)}
          placeholder={SLOT_PLACEHOLDER}
          submit={(text) =>
            applyAttempt(memberSwapAttempt(state, team.teamId, memberIndex, text), app.updateState)
          }
        />
      ) : null}
    </DropZone>
  );
}
