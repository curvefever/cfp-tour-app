import { Alert, BANNER_WIDTH, Button, cn } from '../../components/ui';

/** Shown to an admin whose tab was loaded before the live build: the server refuses its writes until it reloads. */
export function NewVersionBanner() {
  return (
    <Alert
      className={cn('mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2', BANNER_WIDTH)}
      role='alert'
      tone='danger'
    >
      <span>A new version is live — reload to keep editing.</span>
      <Button className='ml-auto' onClick={() => window.location.reload()} size='sm' variant='danger'>
        Reload
      </Button>
    </Alert>
  );
}
