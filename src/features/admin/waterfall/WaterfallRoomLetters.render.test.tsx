// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WaterfallGraphEditor } from './WaterfallGraphEditor';

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({ state: null, updateState: () => {} }),
}));

afterEach(cleanup);

const TWENTY_SEVEN_ROOMS = 'ROUNDS:\nR4 = 27x2\nFinal = 2 FINAL\n\nROUTES:\nR4.AA: 1->Final';

describe('the room cards of a round of more than 26 rooms', () => {
  it('name the 27th room "Room AA"', () => {
    render(
      <WaterfallGraphEditor
        entrantCount={null}
        firstRoundNumber={4}
        onChange={vi.fn()}
        roomSize={{ min: 1, max: 20, ideal: 8 }}
        text={TWENTY_SEVEN_ROOMS}
      />,
    );
    expect(screen.getByText('Room AA')).toBeTruthy();
    expect(screen.getByLabelText('Room AA, rank 2, eliminated')).toBeTruthy();
  });
});
