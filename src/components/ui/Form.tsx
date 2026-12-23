import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from './cn';

const controlClassName =
  'w-full h-10 max-[700px]:h-11 rounded border border-input-border bg-input px-3 text-[15px] text-foreground outline-none transition placeholder:text-muted/70 focus:border-primary focus:ring-2 focus:ring-primary/25 aria-invalid:border-warning disabled:cursor-not-allowed disabled:opacity-70';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props },
  ref,
) {
  return <input ref={ref} className={cn(controlClassName, className)} {...props} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        className={cn(
          controlClassName,
          'h-auto min-h-28 resize-y py-2 leading-7 max-[700px]:h-auto',
          className,
        )}
        {...props}
      />
    );
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, ...props },
  ref,
) {
  return <select ref={ref} className={cn(controlClassName, className)} {...props} />;
});

export function Field({
  children,
  className,
  htmlFor,
  label,
  labelAction,
}: {
  children: ReactNode;
  className?: string;
  htmlFor?: string;
  label: ReactNode;
  /** A control beside the label, outside it (so it is no part of the field's name). */
  labelAction?: ReactNode;
}) {
  const labelElement = (
    <label className='mb-1 block text-sm font-bold' htmlFor={htmlFor}>
      {label}
    </label>
  );
  return (
    <div className={cn('mb-3', className)}>
      {labelAction ? (
        <div className='flex flex-wrap items-center gap-x-2'>
          {labelElement}
          {labelAction}
        </div>
      ) : (
        labelElement
      )}
      {children}
    </div>
  );
}

/** Spin arrows sit inside a number box in Firefox and eat the width a long score needs. */
const noSpinArrowsClass =
  '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';

export function ScoreInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Input
      className={cn('w-22.5 px-2 py-1 text-center text-lg font-bold', noSpinArrowsClass, className)}
      type='number'
      {...props}
    />
  );
}

type CommitScoreInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'> & {
  /** The committed value from state ('' when unset). */
  value: string;
  onCommit: (value: string) => void;
  /** Told what was typed when the box goes away before it was left, so that nothing was saved. */
  onDiscard?: (draft: string) => void;
};

/** A score box that holds what is typed locally and saves it only when the box is left (Tab, Enter or a click elsewhere). */
export function CommitScoreInput({
  value,
  onCommit,
  onDiscard,
  onFocus,
  onKeyDown,
  ...props
}: CommitScoreInputProps) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const dirty = useRef(false);
  /** The last render's values, for the unmount below. */
  const latest = useRef({ draft, value, onDiscard });

  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);

  useEffect(() => {
    latest.current = { draft, value, onDiscard };
  });

  useEffect(
    () => () => {
      const { draft, value, onDiscard } = latest.current;
      if (dirty.current && draft !== value) onDiscard?.(draft);
    },
    [],
  );

  return (
    <ScoreInput
      {...props}
      value={draft}
      onChange={(event) => {
        dirty.current = true;
        setDraft(event.target.value);
      }}
      onFocus={(event) => {
        focused.current = true;
        onFocus?.(event);
      }}
      onBlur={() => {
        focused.current = false;
        if (dirty.current && draft !== value) onCommit(draft);
        else setDraft(value);
        dirty.current = false;
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        onKeyDown?.(event);
      }}
    />
  );
}
