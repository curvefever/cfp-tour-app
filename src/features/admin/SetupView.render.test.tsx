// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import { rosterFor } from '../../domain/tournament/__tests__/test-fixtures';
import type { PersistedSetup } from '../../domain/tournament/types';
import type { CopyOutcome } from './copy-settings/CopySettingsPanel';
import type { TournamentPanel } from './setup/TournamentPanel';
import { SetupView } from './SetupView';

const copy = vi.hoisted((): { source: unknown; outcomes: unknown[] } => ({ source: null, outcomes: [] }));

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    state: {
      ...createDefaultTournamentState({ confirmedCount: 37, players: rosterFor('ffa-individual', 37) }),
      tournamentId: 'tour-1',
    },
    setup: createDefaultSetup(),
    runtime: {},
    updateSetup: () => {},
    updateState: () => {},
  }),
}));
// Only what Copy settings goes through: the Tournament panel's button stands for it.
vi.mock('./setup/TournamentPanel', () => ({
  TournamentPanel: ({ onApplyCopiedSettings }: Parameters<typeof TournamentPanel>[0]) => (
    <button
      type='button'
      onClick={() =>
        copy.outcomes.push(
          onApplyCopiedSettings(copy.source as PersistedSetup, 'Source', {
            rulesText: '',
            roundNotes: undefined,
            gameNotes: undefined,
          }),
        )
      }
    >
      Apply copy
    </button>
  ),
}));
vi.mock('./setup/useAppPlan', () => ({ useAppPlan: () => null }));
vi.mock('../tournaments/note-pictures.server-fns', () => ({ renameNotePictureRounds: vi.fn() }));
vi.mock('./InfoContentPanel', () => ({ InfoContentPanel: () => null }));
vi.mock('./setup/AppPlanPanel', () => ({ AppPlanPanel: () => null }));
vi.mock('./setup/BracketVersionsPanel', () => ({ BracketVersionsPanel: () => null }));
vi.mock('./setup/ConfirmStartBar', () => ({ ConfirmStartBar: () => null }));
vi.mock('./setup/FormatPanel', () => ({ FormatPanel: () => null }));
vi.mock('./setup/LadderPanel', () => ({ LadderPanel: () => null }));
vi.mock('./setup/LayeredPanel', () => ({ LayeredPanel: () => null }));
vi.mock('./setup/RosterPanel', () => ({ RosterPanel: () => null }));
vi.mock('./setup/UpperLowerPanel', () => ({ UpperLowerPanel: () => null }));
vi.mock('./setup/WaterfallPanel', () => ({ WaterfallPanel: () => null }));

afterEach(() => {
  cleanup();
  copy.outcomes.length = 0;
});

/** A source whose graph is named for three qualification rounds: "Round 4". It plays `qualRounds` of them here. */
function sourceSettings(qualRounds: string) {
  return createDefaultSetup({
    scheduleLogic: 'waterfall-bracket',
    poolingPhase: 'qual-table',
    qualRoundsOverride: qualRounds,
    waterfallNumberedFrom: '4',
    waterfallGraph:
      'ROUNDS:\nRound 4 = 8\nFinal = 8 FINAL\n\nROUTES:\nQual: 1-8->Round 4\nRound 4: 1-8->Final',
  });
}

function applyCopy(qualRounds: string): CopyOutcome {
  copy.source = sourceSettings(qualRounds);
  render(<SetupView />);
  fireEvent.click(screen.getByRole('button', { name: 'Apply copy' }));
  return copy.outcomes[0] as CopyOutcome;
}

describe('Copy settings from a tournament with other pooling rounds', () => {
  it('asks for the copied pictures under the new round names', () => {
    expect(applyCopy('4').pictureRenames).toEqual(new Map([['Round 4', 'Round 5']]));
  });

  it('asks for no renames when the copied graph keeps its names', () => {
    expect(applyCopy('3').pictureRenames).toBeUndefined();
  });
});
