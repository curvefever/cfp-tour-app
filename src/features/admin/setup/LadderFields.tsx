import type { PersistedSetup } from '../../../domain/tournament/types';
import { ladderPlaceholders } from './ladder-summary';
import { PlanNumberField } from './PlanParts';

export type LadderFieldKey = 'ladderExpected' | 'ladderInLadder' | 'ladderRounds';

/** The settings the three typed fields read: the form of Setup, or the stored settings of a running tournament. */
export type LadderFieldsForm = Parameters<typeof ladderPlaceholders>[0] &
  Pick<PersistedSetup, LadderFieldKey>;

/**
 * What the numbers of a ladder ask of the organiser: each empty, with the number the app works out as its placeholder.
 * Setup shows all three; the running Admin's card may leave one out and gives its own `idPrefix`. The numbers out of
 * the rounds are typed in the grid, in their rounds.
 */
export function LadderFields({
  form,
  registered,
  onChange,
  hide = [],
  idPrefix = 'cfg',
  firstRoundNumber,
}: {
  form: LadderFieldsForm;
  registered: number | null;
  onChange: (key: LadderFieldKey, value: string) => void;
  hide?: LadderFieldKey[];
  idPrefix?: string;
  /** The first ladder round's number in a tournament under way: the typed numbers out are read against it. */
  firstRoundNumber?: number;
}) {
  const placeholders = ladderPlaceholders(form, registered, firstRoundNumber);
  const number = (key: LadderFieldKey, id: string, label: string, placeholder: string, help: string) =>
    hide.includes(key) ? null : (
      <PlanNumberField
        help={help}
        id={`${idPrefix}-${id}`}
        label={label}
        onChange={(value) => onChange(key, value)}
        placeholder={placeholder}
        value={form[key]}
      />
    );
  return (
    <>
      {number(
        'ladderExpected',
        'ladder-expected',
        'Expected to play (optional)',
        placeholders.play,
        'Empty, 9 in 10 of the registered. The ladder is sized from those who play.',
      )}
      {number(
        'ladderInLadder',
        'ladder-in-ladder',
        'In the ladder (optional)',
        placeholders.inLadder,
        'How many of those who play are in the ladder; the table sends the rest out.',
      )}
      {number(
        'ladderRounds',
        'ladder-rounds',
        'Bracket rounds (optional)',
        placeholders.bracketRounds,
        'The rounds after the table: the ladder rounds, the two-room stage, Semi-Final B and the Final.',
      )}
    </>
  );
}
