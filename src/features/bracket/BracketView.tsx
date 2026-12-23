import { useEffect, useMemo, useState } from 'react';
import { hasBlockingAbsenceQuestions } from '../../domain/tournament/absences';
import { hasPendingColumnTies } from '../../domain/tournament/advancement';
import {
  bracketFollowStatus,
  bracketRoundLabels,
  projectFutureRoundSlots,
} from '../../domain/tournament/bracket';
import { expectedRounds } from '../../domain/tournament/expected-draw';
import { resolveUnitQuery, unitDisplay } from '../../domain/tournament/roster';
import { drawnAheadStatus } from '../../domain/tournament/redraw';
import { redrawAfterCorrection, standingRedrawOffer } from '../../domain/tournament/past-room-corrections';
import { nextRoundUpdate, redrawUpdate } from './next-round-update';
import { withoutRedrawOffer } from '../../domain/tournament/round-as-sent';
import { RedrawOfferNote } from './RedrawOfferNote';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import {
  readBracketFollow,
  readRoundSettingsShown,
  saveBracketFollow,
  saveRoundSettingsShown,
} from '../../lib/persistence/storage';
import { Alert, Button, ButtonRow, Input, PageHeading } from '../../components/ui';
import { finishReminderFor } from '../tournaments/admin-actions';
import { AnnotationsPanel, AnnotationsToggle } from './AnnotationsPanel';
import { BracketInfoBox, InfoToggle } from './BracketInfoBox';
import { FinishReminder } from './FinishReminder';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { useTournamentTitle } from '../tournament/useTournamentTitle';
import { BracketRounds } from './BracketRounds';
import { FollowBanner } from '../tournament/components/FollowBanner';
import { rememberedFollow } from '../tournament/components/follow-text';
import { RoundSettingsToggle } from './RoundSettingsToggle';
import { AbsenceBanners } from './AbsenceBanners';
import { DecidedStrip } from './DecidedStrip';
import { decidedChips } from './decided-chips';
import { LIKELY_ABSENT_LINE_ID, LikelyAbsentLine } from './LikelyAbsentLine';
import { likelyAbsentChips } from './likely-absent-line';
import { TieBanners } from './TieBanners';
import { destinationLabel } from '../tournament/components/exit-text';
import { nextColumnStart, usesDependencyPlay } from '../../domain/tournament/round-columns';
import { canGoBack, goBack } from '../../domain/tournament/go-back';
import { nextRoundPlan } from '../../domain/tournament/waterfall-steps';
import { unscoredRooms } from '../../domain/tournament/scoring';
import { incompleteRoomsMessage, newPlanWarning, unscoredRoomsMessage } from './next-round-warning';
import { nextRoundLine, reopenedNote } from './next-round-line';
import { hasRoundNotes } from './title-bar-marks';
import { usePanelSpace } from './use-panel-space';
import { isDrawPreview, withoutDraw } from './draw-preview';

export function BracketView() {
  const app = useTournamentApp();
  const title = useTournamentTitle();
  const [collapse, setCollapse] = useState<Record<number, boolean>>({});
  const [standingsCollapsed, setStandingsCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [notesOpen, setNotesOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [settingsShown, setSettingsShown] = useState(true);
  const [followKey, setFollowKey] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const panelSpace = usePanelSpace();
  const rosterLoaded = app.state.players.length > 0;
  useEffect(() => {
    if (!app.hydrated) return;
    const stored = rememberedFollow(app.state, readBracketFollow(window.localStorage));
    setFollowKey(stored);
    setQuery(stored ? unitDisplay(app.state, stored).label : '');
    setSettingsShown(readRoundSettingsShown(window.localStorage));
    // Read again when another tournament loads and once its roster arrives, not on every state change.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberate, as the line above says
  }, [app.hydrated, app.state.tournamentId, rosterLoaded]);
  useEffect(() => {
    setCollapse({});
    setStandingsCollapsed(false);
  }, [app.state.tournamentId]);
  // Before the start a viewer sees the shape without names: everything below is read from a draw-free copy.
  const preview = isDrawPreview(app.state, app.isViewer);
  const shown = useMemo(() => (preview ? withoutDraw(app.state) : app.state), [app.state, preview]);
  const shownFollowKey = preview ? null : followKey;
  const follow = useMemo(() => bracketFollowStatus(shown, shownFollowKey), [shown, shownFollowKey]);
  const labels = bracketRoundLabels(shown);
  const projectedSlots = useMemo(() => projectFutureRoundSlots(shown), [shown]);
  // The expected draw is for the organiser: a viewer sees the slot labels until Next Round draws the round.
  const expectedDraw = useMemo(
    () => (preview || app.isViewer ? null : expectedRounds(app.state)),
    [app.state, app.isViewer, preview],
  );
  // Every hook sits above the early return below: the page can be open before the rounds arrive.
  const planWarning = useMemo(() => newPlanWarning(app.state), [app.state]);
  if (!app.state.rounds.length) {
    return (
      <>
        <PageHeading label='Bracket' title={title} />
        <Alert>No tournament has started yet.</Alert>
      </>
    );
  }
  const editable = app.unlocked && !app.isViewer && app.state.started && !app.readOnly;
  const likelyAbsent = editable ? likelyAbsentChips(app.state) : [];
  const decided = editable ? decidedChips(app.state) : [];
  // In dependency play the panel says what the press does (`nextRoundPlan`): the button is disabled only when nothing
  // is finished and a tie or a question blocks; the line under it says what a press does.
  const plan = usesDependencyPlay(app.state) ? nextRoundPlan(app.state) : null;
  const pendingTies = plan ? plan.blocked === 'pending-ties' : hasPendingColumnTies(app.state);
  const pendingAbsences = plan ? plan.blocked === 'pending-absences' : hasBlockingAbsenceQuestions(app.state);
  const currentRound = app.state.rounds[app.state.curRound];
  const isLastRound = plan
    ? plan.hidden
    : nextColumnStart(app.state) >= app.state.rounds.length || currentRound?.bracket === 'grand-final';
  const previousAvailable = canGoBack(app.state);
  const drawnAhead = isLastRound || plan ? 'none' : drawnAheadStatus(app.state, app.state.curRound);
  const planLine = plan ? nextRoundLine(app.state, plan) : null;
  const reopened = plan ? reopenedNote(app.state) : null;
  const redrawOffer = editable ? standingRedrawOffer(app.state) : null;
  function advance() {
    // Last-resort backstop: every known failure mode returns a 'blocked'
    // result instead of throwing, but this guards against any
    // future/unanticipated throw deep in the advancement logic crashing the
    // whole Bracket view mid-tournament.
    const confirmation = plan
      ? { rooms: plan.roomsToConfirm, message: incompleteRoomsMessage }
      : { rooms: unscoredRooms(app.state), message: unscoredRoomsMessage };
    if (confirmation.rooms.length > 0 && !window.confirm(confirmation.message(app.state, confirmation.rooms)))
      return;
    if (planWarning && !window.confirm(`${planWarning} Go on anyway?`)) return;
    let result;
    try {
      result = advanceTournamentRound(app.state);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
      return;
    }
    if (result.status === 'advanced') {
      setMessage('');
      app.updateState(nextRoundUpdate(app.state));
    } else if (result.status === 'blocked') setMessage(result.message);
  }
  function redrawCorrected() {
    if (planWarning && !window.confirm(`${planWarning} Go on anyway?`)) return;
    const result = redrawAfterCorrection(app.state);
    setMessage(result.status === 'stopped' ? (result.message ?? '') : '');
    app.updateState(redrawUpdate(app.state));
  }
  function toggleSettings() {
    saveRoundSettingsShown(window.localStorage, !settingsShown);
    setSettingsShown(!settingsShown);
  }
  function chooseFollow(value: string) {
    setQuery(value);
    const resolved = resolveUnitQuery(app.state, value);
    setFollowKey(resolved);
    saveBracketFollow(window.localStorage, resolved);
  }
  return (
    <div id='br-content' style={panelSpace.style}>
      <PageHeading label='Bracket' title={title} />
      {preview ? (
        <div className='mb-4.5 rounded-xs bg-cfp-game-deep px-3.5 py-2.5 text-sm text-muted outline-2 outline-cfp-game-frame'>
          Bracket preview: players are placed in rooms when the tournament starts.
        </div>
      ) : null}
      <div className='relative mb-4.5 flex flex-wrap items-center gap-2.5'>
        {preview ? null : (
          <>
            <label className='sr-only' htmlFor='br-follow-input'>
              Follow a player
            </label>
            <span className='relative w-60 max-[700px]:w-auto max-[700px]:min-w-0 max-[700px]:flex-1'>
              <Input
                className='h-11 w-full rounded-xs border-2 border-cfp-game-frame bg-cfp-game-deep pr-11 text-[15px] font-semibold'
                id='br-follow-input'
                placeholder='Follow a player or team…'
                type='text'
                value={query}
                onChange={(event) => chooseFollow(event.target.value)}
              />
              {query ? (
                <button
                  aria-label='Stop following'
                  className='absolute top-0 right-0 flex size-11 cursor-pointer items-center justify-center text-[18px] text-muted hover:text-foreground'
                  onClick={() => chooseFollow('')}
                  title='Stop following'
                  type='button'
                >
                  ✕
                </button>
              ) : null}
            </span>
            <FollowBanner
              className='max-[700px]:order-last max-[700px]:basis-full'
              state={app.state}
              followKey={followKey}
              follow={follow}
            />
          </>
        )}
        <div className='ml-auto flex'>
          {hasRoundNotes(app.state) ? (
            <RoundSettingsToggle shown={settingsShown} onToggle={toggleSettings} />
          ) : null}
          <AnnotationsToggle open={notesOpen} onToggle={() => setNotesOpen((open) => !open)} />
          <InfoToggle open={infoOpen} onToggle={() => setInfoOpen((open) => !open)} />
        </div>
        {notesOpen ? <AnnotationsPanel onClose={() => setNotesOpen(false)} /> : null}
        {infoOpen ? <BracketInfoBox onClose={() => setInfoOpen(false)} state={app.state} /> : null}
      </div>
      {editable ? <TieBanners state={app.state} /> : null}
      {editable ? <AbsenceBanners state={app.state} /> : null}
      {likelyAbsent.length ? null : <DecidedStrip chips={decided} />}
      <LikelyAbsentLine chips={likelyAbsent} decided={decided} />
      {message ? <Alert tone='danger'>{message}</Alert> : null}
      {app.unlocked && !app.isViewer && finishReminderFor(app.state) ? (
        <div className='mb-4.5'>
          <FinishReminder />
        </div>
      ) : null}
      <BracketRounds
        state={shown}
        labels={labels}
        projectedSlots={projectedSlots}
        expectedDraw={expectedDraw}
        editable={editable}
        followKey={shownFollowKey}
        preview={preview}
        collapse={collapse}
        onToggleCollapse={(roundIndex, collapsed) =>
          setCollapse((current) => ({ ...current, [roundIndex]: !collapsed }))
        }
        standingsCollapsed={standingsCollapsed}
        onToggleStandings={() => setStandingsCollapsed((current) => !current)}
        onOpenFullTable={() => app.setActiveTab('standings')}
        showSettings={settingsShown}
      />
      {editable && reopened ? (
        <div className='mt-4.5 rounded-xs bg-cfp-game-deep px-3.5 py-2.5 text-sm text-muted outline-2 outline-cfp-game-frame'>
          {reopened}
        </div>
      ) : null}
      {redrawOffer !== null ? (
        <RedrawOfferNote
          labels={labels}
          onKeep={() => app.updateState(withoutRedrawOffer)}
          onRedraw={redrawCorrected}
          roundIndex={redrawOffer}
          state={app.state}
        />
      ) : null}
      {editable && drawnAhead !== 'none' ? (
        <div className='mt-4.5 rounded-xs bg-cfp-game-deep px-3.5 py-2.5 text-sm text-muted outline-2 outline-cfp-game-frame'>
          {destinationLabel(nextColumnStart(app.state), labels)}{' '}
          {drawnAhead === 'redraw'
            ? "is already drawn. Next Round re-draws it from this round's results."
            : "is already drawn and locked. Next Round returns to it unchanged; a correction here won't change its draw."}
        </div>
      ) : null}
      {editable ? (
        <ButtonRow
          className='sticky bottom-2.5 z-20 mt-4.5 rounded-xs bg-cfp-game-deep p-2.5 outline-2 outline-cfp-game-frame'
          ref={panelSpace.panelRef}
        >
          {!isLastRound ? (
            <Button
              variant='success'
              disabled={pendingTies || pendingAbsences}
              title={
                pendingTies
                  ? 'Resolve the tie-break above first'
                  : pendingAbsences
                    ? 'Answer the scores of 0 above first'
                    : undefined
              }
              onClick={advance}
            >
              Next Round →
            </Button>
          ) : null}
          {previousAvailable ? <Button onClick={() => app.updateState(goBack)}>← Previous</Button> : null}
          {likelyAbsent.length ? (
            <Button
              className='ml-auto text-cfp-danger-text'
              onClick={() =>
                document
                  .getElementById(LIKELY_ABSENT_LINE_ID)
                  ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
              }
              size='sm'
              variant='ghost'
            >
              {likelyAbsent.length} likely absent ↑
            </Button>
          ) : null}
          {planLine ? <p className='m-0 basis-full text-sm text-muted'>{planLine}</p> : null}
          {planWarning ? (
            <p className='m-0 basis-full text-sm text-warning' id='new-plan-waiting'>
              {planWarning}
            </p>
          ) : null}
        </ButtonRow>
      ) : null}
    </div>
  );
}
