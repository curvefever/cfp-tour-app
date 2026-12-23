import { useState } from 'react';
import { Alert, Button } from '../../components/ui';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { isDraft } from '../tournaments/tournament-lifecycle';
import { TournamentSettingsRecap } from './RunningAdminStatus';
import { CorrectCurrentRoundPanel } from './live-corrections/CorrectCurrentRoundPanel';
import { RunningInfoPanel } from './RunningInfoPanel';
import { RunningWaterfallPanel } from './waterfall/RunningWaterfallPanel';

/** What "Back to draft" says, beside the button and before it acts. */
const BACK_TO_DRAFT = {
  note: 'Keeps the roster and settings, clears the drawn schedule and every score.',
  confirm:
    'Send this tournament back to draft? Its players and settings stay; the drawn schedule and every score and round played are cleared, and you generate the schedule again.',
};

/** The same on an imported draft that has started, where the button only clears what was played. */
const BACK_TO_DRAFT_ON_A_DRAFT = {
  note: 'Already a draft: this keeps the roster and settings, and clears the drawn schedule and every score.',
  confirm:
    'This tournament is already a draft. Clear what was played? Its players and settings stay; the drawn schedule and every score and round played are cleared, and you generate the schedule again.',
};

export function RunningAdmin() {
  const app = useTournamentApp();
  const state = app.state;
  const round = state.rounds[state.curRound];
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState('');
  if (!round) return <Alert tone='danger'>The saved tournament has no current round.</Alert>;
  const words = isDraft(state) ? BACK_TO_DRAFT_ON_A_DRAFT : BACK_TO_DRAFT;

  async function backToDraftNow() {
    setResetError('');
    setResetting(true);
    const message = await app.backToDraft();
    setResetting(false);
    if (message) setResetError(message);
  }
  return (
    <div className='flex flex-col gap-5' id='panel-running'>
      <TournamentSettingsRecap state={state} />
      {app.readOnly ? null : <CorrectCurrentRoundPanel state={state} />}
      {app.readOnly || !state.rounds.some((entry) => entry.isWaterfall) ? null : (
        <RunningWaterfallPanel state={state} />
      )}
      <RunningInfoPanel />
      {resetError ? <Alert tone='danger'>{resetError}</Alert> : null}
      {app.readOnly ? null : (
        <div className='flex flex-wrap items-center gap-x-4 gap-y-2.5 pt-0.5'>
          <Button
            disabled={resetting}
            onClick={() => {
              if (window.confirm(words.confirm)) void backToDraftNow();
            }}
            variant='danger'
          >
            {resetting ? 'Resetting…' : 'Back to draft'}
          </Button>
          <div className='text-sm text-muted'>{words.note}</div>
        </div>
      )}
    </div>
  );
}
