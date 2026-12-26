import { useState } from 'react';
import {
  advancementEditScope,
  applyAdvancementEdit,
  type AdvancementEditInput,
  type AdvancementScope,
} from '../../../domain/tournament/live-advancement-edit';
import type { TournamentState } from '../../../domain/tournament/types';
import { Alert, Button, ButtonRow, Field, Input } from '../../../components/ui';
import { useTournamentApp } from '../../tournament/TournamentProvider';
import { ifAccepted } from '../../tournament/repeatable-update';

type PoolingScope = Extract<AdvancementScope, { kind: 'pooling' }>;
type BracketScope = Extract<AdvancementScope, { kind: 'bracket' }>;

/** The advancement fields sit side by side and wrap. */
const FIELD_LINE = 'flex flex-wrap items-end gap-x-4 gap-y-2';

function SaveRow({ onSave, error }: { onSave: () => void; error: string }) {
  return (
    <>
      {error ? (
        <Alert className='mt-3' tone='danger'>
          {error}
        </Alert>
      ) : null}
      <ButtonRow className='mt-2.5'>
        <Button variant='primary' onClick={onSave}>
          Save advancement
        </Button>
      </ButtonRow>
    </>
  );
}

/** Applies the edit against the latest state and reports the first problem. */
function useAdvancementSave() {
  const app = useTournamentApp();
  const [error, setError] = useState('');
  function save(input: AdvancementEditInput) {
    const result = applyAdvancementEdit(app.state, input);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError('');
    app.updateState(ifAccepted(app.state, (current) => applyAdvancementEdit(current, input)));
  }
  return { error, save };
}

function PoolingFields({ scope }: { scope: PoolingScope }) {
  const [qualAdv, setQualAdv] = useState(String(scope.qualAdv));
  const [targets, setTargets] = useState(scope.targetsText);
  const { error, save } = useAdvancementSave();
  return (
    <div>
      <div className={FIELD_LINE}>
        {scope.qualAdvEditable ? (
          <Field
            className='mb-0'
            htmlFor='live-qual-adv'
            label={`Advance to bracket (${scope.minQualAdv}–${scope.maxQualAdv})`}
          >
            <Input
              className='h-8 w-24'
              id='live-qual-adv'
              value={qualAdv}
              onChange={(event) => setQualAdv(event.target.value)}
            />
          </Field>
        ) : null}
        <Field className='mb-0' htmlFor='live-targets' label='Advancement targets (blank = automatic)'>
          <Input
            className='h-8 w-72 max-w-full'
            id='live-targets'
            value={targets}
            onChange={(event) => setTargets(event.target.value)}
          />
        </Field>
      </div>
      <SaveRow error={error} onSave={() => save({ kind: 'pooling', qualAdv, targetsText: targets })} />
    </div>
  );
}

function BracketFields({ scope }: { scope: BracketScope }) {
  const [values, setValues] = useState(scope.rounds.map((round) => String(round.advTotal)));
  const { error, save } = useAdvancementSave();
  return (
    <div>
      <div className={FIELD_LINE}>
        {scope.rounds.map((round, index) => (
          <Field
            className='mb-0'
            htmlFor={`live-adv-${round.index}`}
            key={round.index}
            label={`${round.label} — ${round.players} enter, advance`}
          >
            <Input
              className='h-8 w-20'
              id={`live-adv-${round.index}`}
              inputMode='numeric'
              value={values[index]}
              onChange={(event) =>
                setValues(values.map((value, at) => (at === index ? event.target.value : value)))
              }
            />
          </Field>
        ))}
      </div>
      <p className='mt-2 text-sm text-muted'>
        Then Semis with {values.at(-1)} (minimum {scope.minSemisSize}).
      </p>
      <SaveRow error={error} onSave={() => save({ kind: 'bracket', targets: values.map(Number) })} />
    </div>
  );
}

/** The advancement half of "Correct current round"; renders nothing when out of scope. */
export function AdvancementSection({ state }: { state: TournamentState }) {
  const scope = advancementEditScope(state);
  if (scope.kind === 'none') return null;
  // Re-key on what is currently in force so a saved edit or an advance resets the inputs.
  const key =
    scope.kind === 'pooling'
      ? `pooling:${scope.qualAdv}:${scope.targetsText}`
      : scope.rounds.map((round) => `${round.index}:${round.advTotal}`).join('|');
  return (
    <div className='rounded bg-surface-low p-3'>
      <h4 className='mb-2 text-sm font-bold'>Advancement targets</h4>
      {scope.kind === 'pooling' ? (
        <PoolingFields key={key} scope={scope} />
      ) : (
        <BracketFields key={key} scope={scope} />
      )}
    </div>
  );
}
