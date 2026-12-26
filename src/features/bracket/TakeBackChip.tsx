import { cn } from '../../components/ui';

/** Something the organiser decided, as a chip whose ↺ asks it again. */
export function TakeBackChip({
  text,
  className,
  onTakeBack,
}: {
  text: string;
  className?: string | false;
  onTakeBack: () => void;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-xs bg-cfp-game-fold py-0.5 pr-0.5 pl-2 text-xs text-foreground',
        className,
      )}
    >
      {text}
      <button
        aria-label={`Change ${text}`}
        className='inline-flex size-6 cursor-pointer items-center justify-center rounded-xs border-0 bg-transparent text-muted hover:bg-surface-low hover:text-foreground max-[700px]:size-8'
        onClick={onTakeBack}
        title='Change: ask again'
        type='button'
      >
        ↺
      </button>
    </span>
  );
}
