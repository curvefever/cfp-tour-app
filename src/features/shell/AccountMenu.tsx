import { useEffect, useRef, useState } from 'react';

const menuItemClassName =
  'w-full cursor-pointer rounded px-3 py-2 text-left text-sm font-semibold text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary';

/**
 * The signed-in admin in the header, at every width: a circle with the name's initial (a 44 px tap target) that opens a panel with the name and
 * the role, and under them a menu to view the pages as a spectator and to sign out.
 */
export function AccountMenu({
  name,
  role,
  onSignOut,
  onViewAsSpectator,
}: {
  name: string;
  role: string;
  onSignOut: () => void;
  onViewAsSpectator?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  const signedInAs = `Signed in as ${name}${role ? ` · ${role}` : ''}`;

  return (
    <div className='relative' ref={container}>
      <button
        aria-expanded={open}
        aria-haspopup='menu'
        aria-label={signedInAs}
        className='flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded text-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
        onClick={() => setOpen((current) => !current)}
      >
        <span
          aria-hidden='true'
          className='flex size-7.5 items-center justify-center rounded-full bg-surface-hover text-sm font-bold text-foreground uppercase'
        >
          {name.trim().charAt(0)}
        </span>
      </button>
      {open ? (
        <div className='absolute top-full right-0 z-10 mt-1 w-max max-w-64 min-w-44 rounded-md border border-surface-hover bg-surface p-1 shadow-[0_10px_30px_var(--shadow-floating)]'>
          <div className='border-b border-surface-hover px-3 py-2 text-sm break-words'>
            <div className='font-bold text-foreground'>{name}</div>
            {role ? <div className='text-muted'>{role}</div> : null}
          </div>
          <div className='pt-1' role='menu'>
            {onViewAsSpectator ? (
              <button
                autoFocus
                className={menuItemClassName}
                onClick={() => {
                  setOpen(false);
                  onViewAsSpectator();
                }}
                role='menuitem'
              >
                View as spectator
              </button>
            ) : null}
            <button
              autoFocus={!onViewAsSpectator}
              className={menuItemClassName}
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
              role='menuitem'
            >
              Sign out
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
