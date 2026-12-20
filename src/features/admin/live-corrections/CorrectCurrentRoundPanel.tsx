import { advancementEditScope } from '../../../domain/tournament/live-advancement-edit';
import { lineupEditScope } from '../../../domain/tournament/lineup-edit';
import { stageMatchScope } from '../../../domain/tournament/stage-match-edit';
import type { TournamentState } from '../../../domain/tournament/types';
import { SectionPanel } from '../../../components/ui';
import { currentRoundName } from '../current-round-name';
import { AdvancementSection } from './AdvancementSection';
import { LineupSection } from './LineupSection';
import { MatchFormatSection } from './MatchFormatSection';

/**
 * The Admin tab's mid-tournament corrections: the current round's line-up, the advancement counts and the Semis
 * and Finals format. Shown only while at least one is in scope; each section decides for itself what to show.
 */
export function CorrectCurrentRoundPanel({ state }: { state: TournamentState }) {
  const lineup = lineupEditScope(state);
  const advancement = advancementEditScope(state);
  const match = stageMatchScope(state);
  if (!lineup.ok && advancement.kind === 'none' && match.kind === 'none') return null;
  return (
    <SectionPanel
      hint='Changes apply immediately for everyone watching.'
      large
      title={`Correct current round · ${currentRoundName(state)}`}
    >
      <div className='flex flex-col gap-3'>
        <LineupSection state={state} />
        <AdvancementSection state={state} />
        <MatchFormatSection state={state} />
      </div>
    </SectionPanel>
  );
}
