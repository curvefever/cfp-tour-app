import { getAllColumnTies, isTieResolved, qualTieBoundaryText } from '../../domain/tournament/advancement';
import { bracketRoundLabels, roomLetter } from '../../domain/tournament/bracket';
import { resolveTournamentTie, shareTiedPoints } from '../../domain/tournament/score-edits';
import { isGroupExitCutoffKey } from '../../domain/tournament/group-exit';
import { isPoolingRound } from '../../domain/tournament/pooling';
import { qualTableKindOf } from '../../domain/tournament/qual-table-kind';
import { unitDisplay } from '../../domain/tournament/roster';
import { roundsInPlay } from '../../domain/tournament/round-columns';
import { formatStandingValue, heldTieDecision } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { Button, ButtonRow, cn } from '../../components/ui';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { namesItsRooms } from '../tournament/components/room-title';
import { bestPlaceHeading } from './best-place-heading';
import { cutoffTieHeading } from './cutoff-tie-heading';
import { fairCutTieHeading } from './fair-cut-tie-heading';

/** The tied value of a cut-off tie: "7 pts", or "1.3 pts per match" in a group stage with per-match standings. */
function cutoffPointsText(tie: { fp: number; players: ReadonlyArray<{ averagePoints?: number }> }): string {
  const perMatch = tie.players[0]?.averagePoints;
  return perMatch === undefined
    ? `${formatStandingValue(tie.fp)} pts`
    : `${formatStandingValue(perMatch)} pts per match`;
}

export function TieBanners({ state }: { state: TournamentState }) {
  const app = useTournamentApp();
  const ties = getAllColumnTies(state);
  const round = state.rounds[state.curRound];
  const several = roundsInPlay(state).length > 1;
  const labels = bracketRoundLabels(state);
  // Several rounds in play name the round a room tie belongs to (the key starts "r<round index>-"); the one room of a
  // Custom bracket round is named by its round alone.
  const tiedRoomName = (key: string, room: number): string => {
    const roundIndex = Number(/^r(\d+)-/.exec(key)?.[1]);
    const roundName = labels[roundIndex]?.label ?? '';
    const tiedRound = state.rounds[roundIndex];
    if (tiedRound && !namesItsRooms(tiedRound)) return roundName;
    const roomName = `Room ${roomLetter(room)}`;
    return several && roundName ? `${roundName} · ${roomName}` : roomName;
  };
  const poolingRound = round ? isPoolingRound(round) : false;
  // A Swiss whose graph has a Qual line, or an entry round, routes its standings like a qualification table.
  const qualTable = qualTableKindOf(state);
  const tiedLabel = (name: string): string => {
    const group = state.groups.find((entry) => entry.members.includes(name))?.label;
    return `${unitDisplay(state, name).label}${group ? ` (Group ${group})` : ''}`;
  };
  const severalExitTies = Object.keys(ties).filter(isGroupExitCutoffKey).length > 1;
  return Object.entries(ties)
    .filter(([key, tie]) => !isTieResolved(key, tie, state))
    .map(([key, tie]) => {
      const resolved = heldTieDecision(state, key, tie).ranked;
      const remaining = tie.players.filter((player) => !resolved.includes(player.name));
      // A tie across rooms (a best place or the fair cut) picks who goes through, each unit named with its room.
      const acrossRooms = 'kind' in tie;
      const isCutoff = !acrossRooms && !('score' in tie);
      const canShare = !acrossRooms && !isCutoff && poolingRound;
      const boundaryText = 'firstRank' in tie ? qualTieBoundaryText(state, tie) : null;
      const cutoffValue = 'fp' in tie ? cutoffPointsText(tie) : '';
      const isExitTie = isGroupExitCutoffKey(key);
      const tieHeading = (entry: typeof tie): string => {
        if ('kind' in entry) {
          return entry.kind === 'fair-cut'
            ? fairCutTieHeading(entry, labels)
            : bestPlaceHeading(entry, labels);
        }
        if ('score' in entry) {
          return `⚠ Tie-break required — ${tiedRoomName(key, entry.rm)} (score ${entry.score})`;
        }
        return cutoffTieHeading(key, entry, boundaryText, cutoffValue, qualTable, severalExitTies);
      };
      const heading = tieHeading(tie);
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
