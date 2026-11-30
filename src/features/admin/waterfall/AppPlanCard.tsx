import type { ReactNode } from 'react';
import { Alert, Button, ButtonRow } from '../../../components/ui';

interface AppPlanCardProps {
  /** The start of the card's element ids. */
  id: string;
  /** How many there are now and how many the plan in use was made for, as one sentence. */
  counts: string;
  /** The plan in use as shown, or null when it cannot be worked out again. */
  inUse: ReactNode;
  /** The new plan as shown, or null when the numbers typed in the card give none: `refusal` says why. */
  next: ReactNode;
  /** Left out where there is always a new plan to show. */
  refusal?: string;
  /** What stays reachable under the refusal. */
  refusalExtra?: ReactNode;
  /** The numbers that can be typed in the card; left out where none can. */
  fields?: ReactNode;
  error: string;
  changed: boolean;
  onAccept: () => void;
  onKeep: () => void;
  /** Why the plan in use cannot be kept: said in place of "Keep the current plan". */
  cannotKeep?: string;
  /** The two plans one above the other on every screen: for a plan too wide to sit beside another. */
  stacked?: boolean;
}

/** The first sentence of the card of a bracket planned for the number who play. */
export const playCounts = (playNow: number, madeFor: number | null): string =>
  `${playNow} play now, and the plan in use was made for ${madeFor === null ? 'another number who play' : `${madeFor} who play`}.`;

/**
 * A new plan while the table runs: the app's plan for the number there are now, after the plan in use. Nothing changes
 * until "Use the new plan" is pressed; "Keep the current plan" hides the card until that number moves. Where the card
 * has typed numbers they can be changed until the first bracket round is drawn (the card is gone from then on).
 */
export function AppPlanCard({
  id,
  counts,
  inUse,
  next,
  refusal,
  refusalExtra,
  fields,
  error,
  changed,
  onAccept,
  onKeep,
  cannotKeep,
  stacked = false,
}: AppPlanCardProps) {
  return (
    <div className='mb-4 rounded border border-primary p-3' id={`${id}-card`}>
      <b className='block text-sm'>A NEW PLAN FOR THE BRACKET</b>
      <p className='mb-3 mt-1 text-sm text-muted'>{counts} Nothing changes until you use the new plan.</p>
      <div className={stacked ? 'grid grid-cols-1 gap-4' : 'grid gap-4 xl:grid-cols-2'}>
        {inUse ? (
          <PlanBlock id={`${id}-in-use`} title='The plan in use'>
            {inUse}
          </PlanBlock>
        ) : (
          <p className='text-sm text-muted' id={`${id}-in-use`}>
            The plan in use cannot be shown again from the settings. It stays as it is.
          </p>
        )}
        {next ? (
          <PlanBlock id={`${id}-new`} title='The new plan'>
            {next}
          </PlanBlock>
        ) : (
          <div id={`${id}-new`}>
            <Alert tone='danger'>{refusal}</Alert>
            {refusalExtra}
          </div>
        )}
      </div>
      {fields ? (
        <div className='mt-4' id={`${id}-fields`}>
          <b className='mb-2 block text-sm'>Typed numbers</b>
          {fields}
        </div>
      ) : null}
      {error ? (
        <Alert className='mt-3' tone='danger'>
          {error}
        </Alert>
      ) : null}
      <ButtonRow className='mt-3'>
        <Button disabled={!next} onClick={onAccept} variant='primary'>
          Use the new plan
        </Button>
        {cannotKeep ? (
          <span className='self-center text-sm text-warning' id={`${id}-cannot-keep`}>
            {cannotKeep}
          </span>
        ) : (
          <Button onClick={onKeep}>Keep the current plan</Button>
        )}
        {changed ? (
          <span className='self-center text-sm text-muted'>
            Your typed numbers are used when you use the new plan.
          </span>
        ) : null}
      </ButtonRow>
    </div>
  );
}

/** One plan under its title. */
function PlanBlock({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className='min-w-0' id={id}>
      <b className='mb-1 block text-sm'>{title}</b>
      {children}
    </section>
  );
}
