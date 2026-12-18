import { useState } from 'react';
import { isTieResolved } from '../../domain/tournament/advancement';
import type { bracketRoundLabels } from '../../domain/tournament/bracket';
import { answerOf, oneScoreZeroCountsAsPlayed, zeroScoresOfRoom } from '../../domain/tournament/absences';
import { correctPastRoom, type PastRoomTieDecision } from '../../domain/tournament/past-room-corrections';
import { pointsByHandOf } from '../../domain/tournament/hand-points';
import { isPoolingRound } from '../../domain/tournament/pooling';
import { detectTieBreaks } from '../../domain/tournament/room-ties';
import { unitDisplay } from '../../domain/tournament/roster';
import { resolveTournamentTie, shareTiedPoints } from '../../domain/tournament/score-edits';
import { heldTieDecision, roomKeyPrefix } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { Alert, Button, ButtonRow } from '../../components/ui';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { roomRows } from '../../domain/tournament/room-rows';
import { RoomCard } from './RoomCard';
import { ScoreDraftProvider } from './ScoreDraftContext';
import { correctRoomLabel } from './correction-text';
import { PastRoomAbsences } from './PastRoomAbsences';
import { roundRoomContext } from './room-card-context';

/** The ties of the room that the draft leaves undecided, by key. */
function openRoomTies(draft: TournamentState, roundIndex: number, room: number) {
  const round = draft.rounds[roundIndex];
  if (!isPoolingRound(round)) return [];
  const prefix = roomKeyPrefix(roundIndex, room);
  return Object.entries(detectTieBreaks(roundIndex, round, draft)).filter(
    ([key, tie]) => key.startsWith(prefix) && !isTieResolved(key, tie, draft),
  );
}

/** The room's score keys with the draft's value for each (no value for one the draft dropped). */
function draftScores(state: TournamentState, draft: TournamentState, prefix: string) {
  const keys = new Set([...Object.keys(state.scores), ...Object.keys(draft.scores)]);
  return Object.fromEntries(
    [...keys].filter((key) => key.startsWith(prefix)).map((key) => [key, draft.scores[key] ?? null]),
  );
}

/** The answer the draft holds for each score of 0 of the room (a 0 with none is left out: it is asked). */
function draftAnswers(draft: TournamentState, roundIndex: number, room: number) {
  return Object.fromEntries(
    zeroScoresOfRoom(draft, roundIndex, room).flatMap(({ key }) => {
      const answer = answerOf(draft, key);
      return answer ? [[key, answer]] : [];
    }),
  );
}

/** The decisions the draft still holds: those of a tie that stands, with only the units the draft still ranks (an answer can take a unit out of a tie). */
function heldDecisions(
  draft: TournamentState,
  decisions: PastRoomTieDecision[],
  standing: ReturnType<typeof detectTieBreaks>,
): PastRoomTieDecision[] {
  return decisions.flatMap((decision) => {
    const tie = standing[decision.key];
    if (!tie) return [];
    const held = heldTieDecision(draft, decision.key, tie);
    const picks = decision.picks.filter((name) => held.ranked.includes(name));
    const share = decision.share?.every((name) => held.shared.includes(name)) ? decision.share : undefined;
    return picks.length > 0 || share ? [{ ...decision, picks, ...(share ? { share } : {}) }] : [];
  });
}

/** The points by hand the draft holds for each unit of the room: the value as stored, or null for none. */
function draftHands(draft: TournamentState, roundIndex: number, room: number) {
  return Object.fromEntries(
    (draft.assignments[roundIndex] ?? [])
      .filter((entry) => entry.room === room)
      .map(({ name }) => [name, pointsByHandOf(draft, roundIndex, name)]),
  );
}

/**
 * A past room opened for correction: its card on a draft of the state, whose boxes write to the draft until Save keeps
 * them (`correctPastRoom`) or Cancel drops them. A tie the typed scores leave in a pooling room is decided here too.
 */
export function RoomCorrection({
  state,
  roundIndex,
  roomIndex,
  followKey,
  labels,
  onClose,
}: {
  state: TournamentState;
  roundIndex: number;
  roomIndex: number;
  followKey: string | null;
  labels: ReturnType<typeof bracketRoundLabels>;
  onClose: () => void;
}) {
  const app = useTournamentApp();
  const room = roomIndex + 1;
  const [draft, setDraft] = useState(state);
  const [decisions, setDecisions] = useState<Record<string, PastRoomTieDecision>>({});
  const [message, setMessage] = useState('');
  // The rows keep the order they had when the box opened: places and points follow the typed scores, the rows do not move.
  const [rowOrder] = useState(() => roomRows(state, roundIndex, room).rows.map((row) => row.name));
  const waiting =
    !oneScoreZeroCountsAsPlayed(draft) &&
    zeroScoresOfRoom(draft, roundIndex, room).some(({ key }) => answerOf(draft, key) === undefined);
  // A tie at 0 only holds units that played: it is shown once no 0 waits for its answer.
  const ties = waiting ? [] : openRoomTies(draft, roundIndex, room);

  function decide(key: string, change: (decision: PastRoomTieDecision) => PastRoomTieDecision) {
    setDecisions((current) => ({ ...current, [key]: change(current[key] ?? { key, picks: [] }) }));
  }
  function pick(key: string, name: string) {
    setDraft((current) => resolveTournamentTie(current, key, name));
    decide(key, (decision) => ({ ...decision, picks: [...decision.picks, name] }));
  }
  function share(key: string, names: string[]) {
    setDraft((current) => shareTiedPoints(current, key, names));
    decide(key, (decision) => ({ ...decision, share: names }));
  }
  function save() {
    const prefix = roomKeyPrefix(roundIndex, room);
    const standing = detectTieBreaks(roundIndex, draft.rounds[roundIndex], draft);
    const result = correctPastRoom(
      app.state,
      {
        roundIndex,
        room,
        scores: draftScores(state, draft, prefix),
        answers: draftAnswers(draft, roundIndex, room),
        pointsByHand: draftHands(draft, roundIndex, room),
        tieDecisions: heldDecisions(draft, Object.values(decisions), standing),
      },
      Date.now(),
    );
    if (result.status === 'refused') {
      setMessage(result.message);
      return;
    }
    app.updateState(result.state);
    onClose();
  }

  return (
    <div className='flex flex-col gap-2'>
      <div className='text-sm font-bold text-muted'>
        {correctRoomLabel(state, roundIndex, roomIndex, labels)}
      </div>
      <ScoreDraftProvider value={setDraft}>
        <RoomCard
          {...roundRoomContext(draft, roundIndex, { fromSent: false })}
          followKey={followKey}
          labels={labels}
          plain
          rowOrder={rowOrder}
          roomIndex={roomIndex}
          roundIndex={roundIndex}
          rowsEditable
          state={draft}
        />
      </ScoreDraftProvider>
      <PastRoomAbsences draft={draft} room={room} roundIndex={roundIndex} setDraft={setDraft} />
      {ties.map(([key, tie]) => {
        const ranked = heldTieDecision(draft, key, tie).ranked;
        const remaining = tie.players.filter((player) => !ranked.includes(player.name));
        return (
          <div className='rounded-xs bg-danger/12 px-3 py-2.5 outline-2 outline-danger/55' key={key}>
            <div className='text-[13px] text-cfp-text-soft'>
              Tied on {tie.score}:{' '}
              {tie.players.map((player) => unitDisplay(draft, player.name).label).join(', ')} — pick who ranks
              next, or share points
            </div>
            <ButtonRow className='mt-2'>
              {remaining.map((player) => (
                <Button key={player.name} onClick={() => pick(key, player.name)} size='sm' variant='warning'>
                  {unitDisplay(draft, player.name).label} ranks next
                </Button>
              ))}
              <Button
                onClick={() =>
                  share(
                    key,
                    remaining.map((player) => player.name),
                  )
                }
                size='sm'
              >
                Share points
              </Button>
            </ButtonRow>
          </div>
        );
      })}
      {message ? <Alert tone='danger'>{message}</Alert> : null}
      <ButtonRow className='mt-0'>
        <Button onClick={save} variant='success'>
          Save
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </ButtonRow>
    </div>
  );
}
