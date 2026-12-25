import { getAllColumnTies, isTieResolved } from '../../domain/tournament/advancement';
import { roomLetter } from '../../domain/tournament/room-letter';
import { resolveTournamentTie, shareTiedPoints } from '../../domain/tournament/score-edits';
import { isGroupExitCutoffKey } from '../../domain/tournament/group-exit';
import { isPoolingRound } from '../../domain/tournament/pooling';
import { unitDisplay } from '../../domain/tournament/roster';
import { heldTieDecision } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { Button, ButtonRow, cn } from '../../components/ui';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { tieHeading } from './tie-heading';

export function TieBanners({ state }: { state: TournamentState }) {
  const app = useTournamentApp();
  const ties = getAllColumnTies(state);
  const round = state.rounds[state.curRound];
  const poolingRound = round ? isPoolingRound(round) : false;
  const tiedLabel = (name: string): string => {
    const group = state.groups.find((entry) => entry.members.includes(name))?.label;
    return `${unitDisplay(state, name).label}${group ? ` (Group ${group})` : ''}`;
  };
  return Object.entries(ties)
    .filter(([key, tie]) => !isTieResolved(key, tie, state))
    .map(([key, tie]) => {
      const resolved = heldTieDecision(state, key, tie).ranked;
      const remaining = tie.players.filter((player) => !resolved.includes(player.name));
      // A tie across rooms (a best place or the fair cut) picks who goes through, each unit named with its room.
      const acrossRooms = 'kind' in tie;
      const isCutoff = !acrossRooms && !('score' in tie);
      const canShare = !acrossRooms && !isCutoff && poolingRound;
      const isExitTie = isGroupExitCutoffKey(key);
      const heading = tieHeading(state, key, tie, ties);
      const playerLabel = (player: { name: string }): string =>
        `${tiedLabel(player.name)}${acrossRooms && 'room' in player ? ` (Room ${roomLetter(Number(player.room))})` : ''}`;
      const goesThrough = isExitTie || acrossRooms;
      return (
        <div
          className={cn(
            'mb-4.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xs px-4 py-3 outline-2',
            isCutoff ? 'bg-warning/10 outline-warning/55' : 'bg-danger/12 outline-danger/55',
          )}
          key={key}
        >
          <div>
            <div
              className={cn(
                'text-base font-bold',
                isCutoff ? 'text-cfp-orange-text' : 'text-cfp-danger-text',
              )}
            >
              {heading}
            </div>
            <div className='mt-1 text-[13px] text-cfp-text-soft'>
              {resolved.length
                ? `Ranked so far: ${resolved.map((name) => unitDisplay(state, name).label).join(' > ')} — `
                : ''}
              tied: {tie.players.map(playerLabel).join(', ')} —{' '}
              {goesThrough ? 'pick who goes through' : 'pick who ranks next'}
              {canShare ? ', or share points' : ''}
            </div>
          </div>
          <ButtonRow className='mt-0'>
            {remaining.map((player) => (
              <Button
                size='sm'
                variant='warning'
                key={player.name}
                onClick={() => app.updateState((current) => resolveTournamentTie(current, key, player.name))}
              >
                {unitDisplay(state, player.name).label}
                {acrossRooms && 'room' in player ? ` (Room ${roomLetter(Number(player.room))})` : ''}{' '}
                {goesThrough ? 'goes through' : 'ranks next'}
              </Button>
            ))}
            {canShare ? (
              <Button
                size='sm'
                onClick={() =>
                  app.updateState((current) =>
                    shareTiedPoints(
                      current,
                      key,
                      remaining.map((player) => player.name),
                    ),
                  )
                }
              >
                Share points
              </Button>
            ) : null}
          </ButtonRow>
        </div>
      );
    });
}
