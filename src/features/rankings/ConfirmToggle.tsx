import type { ReactNode } from 'react';
import type { TournamentTeam } from '../../domain/tournament/types';
import type { TeamConfirmation } from '../../domain/tournament/confirmations';
import { Button, cn } from '../../components/ui';
import {
  teamConfirmationText,
  toggleTitle,
  type ToggleMark,
} from '../tournament/components/confirmation-view';
import { CHIP_BUTTON, ICON_BUTTON } from './tool-buttons';
import {
  useConfirmationClick,
  useTeamConfirmationClick,
} from '../tournament/components/useConfirmationClick';

const SIZES = {
  row: ICON_BUTTON,
  chip: `${CHIP_BUTTON} text-xs`,
} as const;

/**
 * The first control of a player row: ✓ on green when confirmed, ? on red when not, so the state is not only colour.
 * Before the start a score confirms the player and locks the toggle. After it a ✓ stays clickable: a click declares the
 * player absent from the next round, and the "?" it leaves (like a likely absentee's) is clicked back to ✓.
 */
export function ConfirmToggle({
  mark,
  name,
  size = 'row',
}: {
  mark: ToggleMark;
  name: string;
  size?: keyof typeof SIZES;
}) {
  const click = useConfirmationClick();
  const { declarable, source } = mark;
  const confirmed = source !== null;
  const title = toggleTitle(mark);
  return (
    <Button
      aria-label={`Confirmed: ${name}`}
      aria-pressed={confirmed}
      className={cn(SIZES[size], confirmed && 'bg-cfp-green-dim text-cfp-green-text disabled:opacity-70')}
      disabled={source === 'score' && !declarable}
      onClick={() => click(name)}
      size='sm'
      title={title}
      variant={confirmed ? 'secondary' : 'danger'}
    >
      {confirmed ? '✓' : '?'}
    </Button>
  );
}

const DOT_COLOURS = { all: 'bg-success', some: 'bg-warning', none: 'bg-danger' } as const;

/**
 * A team's name behind its confirmation dot (green, orange or red), with "1/3" after the name while partial. Given the
 * `team` (the Manage teams rows), dot and name are one button for the organiser: before the start it confirms every
 * member, after it declares every member absent from the next round, or marks an absent team back
 * (`clickTeamConfirmation`). A team is absent only when every member is.
 */
export function TeamConfirmationLabel({
  absent = false,
  children,
  confirmation,
  team,
}: {
  absent?: boolean;
  children: ReactNode;
  confirmation: TeamConfirmation;
  team?: TournamentTeam;
}) {
  const click = useTeamConfirmationClick();
  const content = (
    <>
      <span
        aria-label={teamConfirmationText(confirmation)}
        className={cn('inline-block size-2.5 shrink-0 rounded-full', DOT_COLOURS[confirmation.level])}
        role='img'
      />
      {children}
      {confirmation.level === 'some' ? (
        <small className='font-normal text-muted'>
          {confirmation.confirmed}/{confirmation.total}
        </small>
      ) : null}
    </>
  );
  if (!team) return <span className='inline-flex min-w-0 items-center gap-1.5'>{content}</span>;
  return (
    <button
      aria-label={absent ? `${team.teamName} absent` : `All of ${team.teamName} present`}
      aria-pressed={absent}
      className='inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left'
      onClick={() => click(team)}
      title={
        absent
          ? 'Absent from the next round — click when back'
          : 'Click to mark every member absent from the next round'
      }
      type='button'
    >
      {content}
    </button>
  );
}
