import { Textarea } from '../../../components/ui';
import { EditAnywayButton } from '../../presence/EditAnywayButton';
import { PresenceField } from '../../presence/PresenceField';
import { useTextLock } from '../../presence/useTextLock';

/**
 * One typed box of the roster panel, shut while another admin is in it. The lock lives with the box: one removed under
 * the cursor, which sends no blur, does not count this admin as still in it when it is back.
 */
export function RosterBox({
  id,
  label,
  className,
  value,
  placeholder,
  onChange,
}: {
  id: string;
  label: string;
  className: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  const lock = useTextLock(id);
  return (
    <PresenceField
      className='mb-0'
      htmlFor={id}
      label={label}
      labelAction={lock.lockedBy ? <EditAnywayButton lock={lock} /> : null}
    >
      <Textarea
        id={id}
        className={className}
        value={value}
        disabled={Boolean(lock.lockedBy)}
        onFocus={lock.onFocus}
        onBlur={lock.onBlur}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
    </PresenceField>
  );
}
