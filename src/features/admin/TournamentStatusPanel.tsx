import { useState } from 'react';
import { computeRankings } from '../../domain/tournament/rankings';
import { Alert, Badge, Button } from '../../components/ui';
import {
  adminActions,
  stateSubject,
  statusExplanation,
  type StatusButton,
} from '../tournaments/admin-actions';
import { ADMIN_STATUS_PILLS } from '../tournaments/phase-display';
import { scheduledParts } from '../tournaments/tournament-info';
import { tournamentPhase } from '../tournaments/tournament-lifecycle';
import { useTournamentApp } from '../tournament/TournamentProvider';
import type { ExportOutcome } from '../tournament/useTournamentTransfer';
import { DeleteTournamentDialog } from './DeleteTournamentDialog';
import { useStatusAction } from './useStatusAction';

const BUTTON_LABELS: Record<StatusButton, string> = {
  publish: 'Publish',
  unpublish: 'Unpublish',
  finish: 'Finish tournament',
  reopen: 'Reopen',
  delete: 'Delete tournament',
};

/** Publish and Finish are the step the tournament is waiting for; Publish reads as plain while it is refused. */
function buttonVariant(action: StatusButton, refused: boolean): 'primary' | 'secondary' | 'danger' {
  if (action === 'delete') return 'danger';
  if (action === 'finish') return 'primary';
  return action === 'publish' && !refused ? 'primary' : 'secondary';
}

/** The status of the loaded tournament: its pill, what it means, the buttons its status allows, and Export. */
export function TournamentStatusPanel() {
  const app = useTournamentApp();
  const { state } = app;
  const { working, error, run: runStatusAction } = useStatusAction();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState<ExportOutcome | null>(null);
  const subject = stateSubject(state);
  // A state with no list entry (not loaded, or deleted) has no status to show.
  if (!subject) return null;
  const finalComplete = computeRankings(state)?.finalComplete ?? false;
  const { actions } = adminActions(subject, finalComplete);
  const nowMs = Date.now();
  const pill = ADMIN_STATUS_PILLS[tournamentPhase(subject, nowMs)];
  const explanation = statusExplanation(subject, {
    finalComplete,
    startedText:
      subject.scheduledAt === null
        ? null
        : scheduledParts(subject.scheduledAt, nowMs, { relative: false }).date,
  });

  async function run(action: StatusButton) {
    await runStatusAction(action);
    setConfirmingDelete(false);
  }

  async function exportFile() {
    setExported(null);
    setExporting(true);
    setExported(await app.exportTournament());
    setExporting(false);
  }

  return (
    <section
      aria-label='Tournament status'
      className='flex flex-col gap-3 rounded-md border border-surface-hover bg-surface px-4.5 py-3.5'
    >
      <div className='flex flex-wrap items-center gap-x-4.5 gap-y-3'>
        <div className='flex items-center gap-2'>
          <Badge className='px-2.25 py-1 text-xs' tone={pill.tone}>
            {pill.label}
          </Badge>
          {subject.testRun ? <Badge className='px-2.25 py-1 text-xs text-muted'>Test run</Badge> : null}
        </div>
        <p
          className={
            explanation.reminder
              ? 'flex-[1_1_300px] text-[15px] font-bold text-cfp-green-text'
              : 'flex-[1_1_260px] text-sm text-cfp-text-soft'
          }
        >
          {explanation.text}
          {explanation.hint ? <span className='text-cfp-orange-text'> {explanation.hint}</span> : null}
        </p>
        {actions.map(({ action, refusal }) => (
          <Button
            className='max-[700px]:w-full'
            key={action}
            variant={buttonVariant(action, Boolean(refusal))}
            disabled={Boolean(refusal) || working !== null}
            onClick={() => (action === 'delete' ? setConfirmingDelete(true) : void run(action))}
          >
            {working === action ? 'Working…' : BUTTON_LABELS[action]}
          </Button>
        ))}
        <Button className='max-[700px]:w-full' disabled={exporting} onClick={() => void exportFile()}>
          {exporting ? 'Exporting…' : 'Export'}
        </Button>
      </div>
      {exported ? <Alert tone={exported.tone}>{exported.message}</Alert> : null}
      {error ? <Alert tone='danger'>{error}</Alert> : null}
      {confirmingDelete ? (
        <DeleteTournamentDialog
          onCancel={() => setConfirmingDelete(false)}
          onDelete={() => void run('delete')}
          title={state.title}
          working={working !== null}
        />
      ) : null}
    </section>
  );
}
