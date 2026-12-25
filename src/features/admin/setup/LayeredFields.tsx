import { Select } from '../../../components/ui';
import type { PersistedSetup } from '../../../domain/tournament/types';
import { formHasEntryRound } from '../../../domain/tournament/entry-round';
import { PresenceField } from '../../presence/PresenceField';
import { layeredPlaceholders, shortTopRoom, topLevelHint } from './layered-summary';
import { PlanNumberField } from './PlanParts';

type NumberKey = 'layeredExpected' | 'layeredInBracket' | 'layeredRounds' | 'layeredTop';
export type LayeredFieldKey = NumberKey | 'layeredLevels';

/** The settings the five typed fields read: the form of Setup, or the stored settings of a running tournament. */
export type LayeredFieldsForm = Parameters<typeof layeredPlaceholders>[0] &
  Pick<PersistedSetup, LayeredFieldKey>;

/**
 * What the numbers of a layered bracket ask of the organiser: each empty, with the number the app works out as its
 * placeholder. Setup shows all five; the running Admin's card leaves out "Expected to play" (it is the number who play
 * now) and gives its own `idPrefix`.
 */
export function LayeredFields({
  form,
  registered,
  onChange,
  hide = [],
  idPrefix = 'cfg',
}: {
  form: LayeredFieldsForm;
  registered: number | null;
  onChange: (key: LayeredFieldKey, value: string) => void;
  hide?: LayeredFieldKey[];
  idPrefix?: string;
}) {
  const placeholders = layeredPlaceholders(form, registered);
  const entryRound = formHasEntryRound(form);
  const number = (key: NumberKey, id: string, label: string, placeholder: string, help: string) =>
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
        'layeredExpected',
        'layered-expected',
        'Expected to play (optional)',
        placeholders.play,
        'Empty, 9 in 10 of the registered. The bracket is sized from those who play.',
      )}
      {number(
        'layeredInBracket',
        'layered-in-bracket',
        'In the bracket (optional)',
        placeholders.inBracket,
        entryRound
          ? 'How many of those who play are in the bracket. Empty, everyone who plays; a smaller number sends the rest out after the entry round.'
          : 'How many of those who play are in the bracket; the table sends the rest out.',
      )}
      {number(
        'layeredRounds',
        'layered-rounds',
        'Bracket rounds (optional)',
        placeholders.bracketRounds,
        entryRound
          ? 'The rounds after the entry round, Semi-Final B and the Final included.'
          : 'The rounds after the table, Semi-Final B and the Final included.',
      )}
      <PresenceField htmlFor={`${idPrefix}-layered-levels`} label='Levels (optional)'>
        <Select
          id={`${idPrefix}-layered-levels`}
          value={form.layeredLevels}
          onChange={(e) => onChange('layeredLevels', e.target.value)}
        >
          <option value=''>{`Automatic: ${placeholders.levels}`}</option>
          <option value='2'>2</option>
          <option value='3'>3</option>
        </Select>
      </PresenceField>
      {number(
        'layeredTop',
        'layered-top',
        'Top level (optional)',
        placeholders.topLevel,
        topLevelHint(form, shortTopRoom(form, registered)),
      )}
    </>
  );
}
