import { redrawTargets } from '../../domain/tournament/past-room-corrections';
import type { bracketRoundLabels } from '../../domain/tournament/bracket';
import type { TournamentState } from '../../domain/tournament/types';
import { Button, ButtonRow } from '../../components/ui';
import { destinationLabel } from '../tournament/components/exit-text';

/** "Round 2 and Round 3": the labels of some rounds, joined as a sentence. */
function joinLabels(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** After a correction to the round before the one in play: the next round was drawn from the old results, so it offers to draw it again. */
export function RedrawOfferNote({
  state,
  roundIndex,
  labels,
  onRedraw,
  onKeep,
}: {
  state: TournamentState;
  /** The corrected round. */
  roundIndex: number;
  labels: ReturnType<typeof bracketRoundLabels>;
  onRedraw: () => void;
  onKeep: () => void;
}) {
  const targets = redrawTargets(state);
  const drawn = joinLabels(targets.map((index) => destinationLabel(index, labels)));
  return (
    <div className='mt-4.5 rounded-xs bg-cfp-game-deep px-3.5 py-2.5 text-sm text-muted outline-2 outline-cfp-game-frame'>
      <p className='m-0'>
        {drawn} {targets.length > 1 ? 'were' : 'was'} drawn before {destinationLabel(roundIndex, labels)} was
        corrected.
      </p>
      <ButtonRow className='mt-2'>
        <Button onClick={onRedraw} size='sm' variant='success'>
          Re-draw {drawn}
        </Button>
        <Button onClick={onKeep} size='sm'>
          Keep the draw
        </Button>
      </ButtonRow>
    </div>
  );
}
