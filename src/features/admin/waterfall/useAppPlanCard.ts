import { useMemo, useState } from 'react';
import type { AppPlanCheck, AppPlanSaved } from '../../../domain/tournament/app-plan-replan';
import type { TournamentSettings, TournamentState } from '../../../domain/tournament/types';
import { useTournamentApp } from '../../tournament/TournamentProvider';

/** The re-planning of one kind of bracket the app wrote, as its card calls it. Kept outside the component: it never changes. */
export interface AppPlanActions<Plan, Overrides> {
  check: (state: TournamentState, overrides?: Overrides) => AppPlanCheck<Plan>;
  accept: (state: TournamentState, overrides?: Overrides) => AppPlanSaved;
  keep: (state: TournamentState) => TournamentState;
  overrideKeys: ReadonlyArray<keyof Overrides & keyof TournamentSettings>;
}

/**
 * What a card for a new plan holds: the waiting plan, the numbers being typed in the card and the plan they propose, and
 * what its two buttons do.
 */
export function useAppPlanCard<Plan, Overrides extends Partial<TournamentSettings>>(
  state: TournamentState,
  actions: AppPlanActions<Plan, Overrides>,
) {
  const app = useTournamentApp();
  const [draft, setDraft] = useState<Partial<TournamentSettings>>({});
  const [error, setError] = useState('');
  const waiting = useMemo(() => actions.check(state), [actions, state]);
  // With nothing typed here the proposal is the waiting plan: it is not worked out twice.
  const proposal = useMemo(
    () => (Object.keys(draft).length === 0 ? waiting : actions.check(state, draft as Overrides)),
    [actions, state, draft, waiting],
  );
  const stored: Partial<TournamentSettings> = state.settings ?? {};

  function type(key: keyof Overrides & keyof TournamentSettings, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError('');
  }

  function acceptPlan() {
    const result = actions.accept(app.state, draft as Overrides);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDraft({});
    app.updateState(result.state);
  }

  function keepPlan() {
    setDraft({});
    app.updateState(actions.keep(app.state));
  }

  return {
    waiting,
    proposal,
    /** The stored settings with the numbers typed in the card over them. */
    typed: { ...stored, ...draft },
    changed: actions.overrideKeys.some((key) => (draft[key] ?? stored[key]) !== stored[key]),
    error,
    type,
    acceptPlan,
    keepPlan,
  };
}
