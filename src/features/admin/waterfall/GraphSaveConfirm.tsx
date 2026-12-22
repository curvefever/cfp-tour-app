import { unitDisplay } from '../../../domain/tournament/roster';
import type { TournamentState } from '../../../domain/tournament/types';
import type { SplitTieUnit } from '../../../domain/tournament/waterfall-live-edit-exit';
import { Alert, Button, ButtonRow } from '../../../components/ui';
import { joinWithAnd } from '../../../lib/join-with-and';
import { ordinal } from '../../../lib/ordinal';

/** What a graph save has to ask about before it is applied. */
export interface GraphSaveQuestion {
  /** The round or rounds it re-draws, or null. */
  redrawnRound: string | null;
  splitTies: SplitTieUnit[][];
}

/** Who finished level and where the save sends each of them. */
function splitTieText(state: TournamentState, run: SplitTieUnit[]): string {
  const units = run.map((unit) => ({ ...unit, label: unitDisplay(state, unit.name).label }));
  const sent = units.map(
    ({ label, place, destination }) =>
      `${label} (${ordinal(place)}) ${destination === null ? 'out' : `to ${destination}`}`,
  );
  return `${joinWithAnd(units.map((unit) => unit.label))} finished level, and nobody has decided between them. This save sends ${joinWithAnd(sent)}. To choose otherwise, cancel and swap their places in the graph.`;
}

/** The one box a graph save asks in: the level units it splits, then the rooms it re-draws. */
export function GraphSaveConfirm({
  state,
  question,
  onContinue,
  onCancel,
}: {
  state: TournamentState;
  question: GraphSaveQuestion;
  onContinue: () => void;
  onCancel: () => void;
}) {
  return (
    <Alert className='mt-3' tone='danger'>
      {question.splitTies.map((run) => (
        <p className='mb-2' key={run[0].name}>
          {splitTieText(state, run)}
        </p>
      ))}
      {question.redrawnRound ? (
        <p>
          This re-draws &quot;{question.redrawnRound}&quot;&apos;s rooms. Players will be told their new rooms
          through the live Bracket. Continue?
        </p>
      ) : null}
      <ButtonRow className='mt-2'>
        <Button onClick={onContinue} variant='danger'>
          Continue
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </ButtonRow>
    </Alert>
  );
}
