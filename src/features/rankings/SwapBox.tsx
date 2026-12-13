import { useState } from 'react';
import { Button, Input } from '../../components/ui';

/**
 * The ⇄ box in place: a row under the unit with an input, Swap and Cancel. Enter swaps and Escape closes. A refusal is
 * shown as a line of danger text under the input and the box stays open. `submit` answers the refusal, or null when
 * the swap was made (the box then closes through `onClose`).
 */
export function SwapBox({
  label,
  onClose,
  placeholder,
  submit,
}: {
  /** What is being swapped, for the accessible names ("Ann", "Team Red", "Red · Bob"). */
  label: string;
  onClose: () => void;
  placeholder: string;
  submit: (text: string) => string | null;
}) {
  const [text, setText] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);
  const swap = () => {
    const answer = submit(text);
    setRefusal(answer);
    if (answer === null) onClose();
  };
  return (
    <div className='flex flex-col gap-1 text-xs'>
      <div className='flex items-center gap-2'>
        <Input
          aria-label={`Replacement for ${label}`}
          autoFocus
          className='min-w-0 flex-1'
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') swap();
            if (event.key === 'Escape') onClose();
          }}
          placeholder={placeholder}
          type='text'
          value={text}
        />
        <Button aria-label={`Confirm swap of ${label}`} onClick={swap} size='sm' variant='warning'>
          Swap
        </Button>
        <Button aria-label={`Cancel swap of ${label}`} onClick={onClose} size='sm' variant='ghost'>
          Cancel
        </Button>
      </div>
      {refusal ? (
        <div className='text-danger' role='alert'>
          {refusal}
        </div>
      ) : null}
    </div>
  );
}
