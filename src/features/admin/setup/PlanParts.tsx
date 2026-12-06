import { Button, ButtonRow, Input } from '../../../components/ui';
import { PresenceField } from '../../presence/PresenceField';

/** The parts the Setup panels of the brackets the app writes from a plan (the layered bracket and the ladder) share. */

const USUAL_LINE =
  'The usual tournament has 4 table rounds with the first not counted, and two games for the Semi-Finals and the Final. The form has other values.';
/** With an entry round the table rounds are fixed: only the games of the Semi-Finals and the Final can differ. */
const USUAL_LINE_ENTRY_ROUND =
  'The usual tournament has two games for the Semi-Finals and the Final. The form has other values.';

/** The numbers of a plan, each with who set it and why. */
export function PlanNumberList({
  numbers,
  id,
}: {
  numbers: Array<{ key: string; label: string; value: string; source: string }>;
  id: string;
}) {
  return (
    <ul className='flex flex-col gap-1.5' id={id}>
      {numbers.map((number) => (
        <li className='flex flex-col text-sm' key={number.key}>
          <span>
            <b>{number.label}</b> <span>{number.value}</span>
          </span>
          <span className='text-muted'>{number.source}</span>
        </li>
      ))}
    </ul>
  );
}

/** A number the organiser may type: empty, with the number the app works out as its placeholder. */
export function PlanNumberField({
  id,
  label,
  placeholder,
  value,
  help,
  onChange,
}: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  help: string;
  onChange: (value: string) => void;
}) {
  return (
    <PresenceField htmlFor={id} label={label}>
      <Input
        id={id}
        type='number'
        min='1'
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className='text-xs text-muted'>{help}</p>
    </PresenceField>
  );
}

/** A typed line for something the plan does not have: shown, never dropped silently, and cleared by the organiser. */
export function NoLongerApplies({
  name,
  what,
  onClear,
}: {
  name: string;
  what: string;
  onClear: (name: string) => void;
}) {
  return (
    <li className='flex flex-wrap items-center gap-2 text-sm' data-no-longer-applies={name}>
      <span>
        <b>{name}</b> {what}
      </span>
      <span className='text-warning'>no longer applies</span>
      <Button onClick={() => onClear(name)}>Clear</Button>
    </li>
  );
}

/** While a bracket is refused: the lines typed per round, so that one can be cleared and the plan tried again. */
export function TypedLinesToClear({
  id,
  lines,
  onClear,
}: {
  id: string;
  lines: Array<{ name: string; what: string }>;
  onClear: (name: string) => void;
}) {
  if (lines.length === 0) return null;
  return (
    <ul className='mt-3 flex flex-col gap-1.5' id={id}>
      {lines.map((line) => (
        <li className='flex flex-wrap items-center gap-2 text-sm' key={line.name}>
          <span>
            <b>{line.name}</b> {line.what}, yours
          </span>
          <Button onClick={() => onClear(line.name)}>Clear</Button>
        </li>
      ))}
    </ul>
  );
}

/** Said when the form's table rounds, Semis or Finals format differ from the usual values, with the button that sets them. */
export function UsualValuesNote({
  id,
  onUse,
  entryRound = false,
}: {
  id: string;
  onUse: () => void;
  entryRound?: boolean;
}) {
  return (
    <div className='flex flex-col gap-2' id={id}>
      <p className='text-sm text-muted'>{entryRound ? USUAL_LINE_ENTRY_ROUND : USUAL_LINE}</p>
      <ButtonRow>
        <Button onClick={onUse}>Use the usual values</Button>
      </ButtonRow>
    </div>
  );
}
