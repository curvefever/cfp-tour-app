import { finalsProgressState } from '../../domain/tournament/finals';
import { roomGameColumns } from '../../domain/tournament/game-columns';
import { getGameFormat } from '../../domain/tournament/formats';
import { isMatchRound, unneededGames } from '../../domain/tournament/match-format';
import { flagFinalGameAnonymous, unflagFinalGameAnonymous } from '../../domain/tournament/score-edits';
import { teamInRound } from '../../domain/tournament/member-history';
import { unitDisplay } from '../../domain/tournament/roster';
import { seedOrder } from '../../domain/tournament/room-seed-order';
import { scoredTeamSize } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { Button, ButtonRow } from '../../components/ui';
import { FINAL_SCORES_FIELD } from '../presence/presence.shared';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { GamesHeader } from './GameScores';
import { FinalRow } from './FinalRow';
import { RoomFrame } from './RoomCard';
import { scrollableCardClass, scrollableRowsClass } from './game-columns';
import { roundMatchTag } from '../tournament/components/match-format-tag';
import { namesItsRooms, roomTitle } from '../tournament/components/room-title';

/** The Grand Final race: who is ahead of whom, and who has won. */
function RaceLine({
  race,
  state,
}: {
  race: NonNullable<ReturnType<typeof finalsProgressState>['race']>;
  state: TournamentState;
}) {
  return (
    <div className='text-sm leading-relaxed text-muted'>
      <span className='text-primary'>{unitDisplay(state, race.wbName).label}</span> <b>{race.wbWins}</b>/
      {race.wbTarget} <span className='opacity-50'>·</span>{' '}
      <span className='text-warning'>{unitDisplay(state, race.lbName).label}</span> <b>{race.lbWins}</b>/
      {race.lbTarget}{' '}
      {race.decided ? (
        <span className='font-semibold text-success'>
          🏆 {unitDisplay(state, race.winnerName as string).label} wins
        </span>
      ) : null}
    </div>
  );
}

/** The game tabs and the Total tab (admins): the active one is the primary button, an anonymous game the warning one. */
function GameTabs({
  activeTab,
  anonymousGames,
  games,
  notNeeded,
  onTabChange,
  tab,
  totalLabel,
}: {
  activeTab: number;
  anonymousGames: number[];
  games: number;
  /** Games after the deciding game of a Best-of Final: their tabs are off. */
  notNeeded: number[];
  onTabChange: (tab: number) => void;
  tab: number;
  totalLabel: string;
}) {
  return (
    <ButtonRow className='mt-0'>
      {Array.from({ length: games }, (_, index) => (
        <Button
          disabled={notNeeded.includes(index + 1)}
          key={index}
          onClick={() => onTabChange(index + 1)}
          title={notNeeded.includes(index + 1) ? 'Not needed: the match is decided' : undefined}
          size='sm'
          variant={
            activeTab === index + 1 && tab !== 0
              ? 'primary'
              : anonymousGames.includes(index + 1)
                ? 'warning'
                : 'secondary'
          }
        >
          G{index + 1}
        </Button>
      ))}
      <Button onClick={() => onTabChange(0)} size='sm' variant={tab === 0 ? 'primary' : 'secondary'}>
        📊 {totalLabel}
      </Button>
    </ButtonRow>
  );
}

export function FinalColumn({
  state,
  roundIndex,
  editable,
  followed,
  tab,
  onTabChange,
}: {
  state: TournamentState;
  roundIndex: number;
  editable: boolean;
  followed: string | null;
  tab: number;
  onTabChange: (tab: number) => void;
}) {
  const app = useTournamentApp();
  const round = state.rounds[roundIndex];
  const assignments = state.assignments[roundIndex] ?? [];
  const progress = finalsProgressState(state, roundIndex, round);
  const teamSize = getGameFormat(state.gameFormat)?.teamSize ?? 0;
  const games = round.numGames ?? 1;
  const columns = roomGameColumns(state, roundIndex, 1);
  const showsWins = progress.isGrandFinal || isMatchRound(round);
  const notNeeded = unneededGames(state, roundIndex, 1);
  const activeTab = Math.min(tab, games);
  const anonymousGames = round.anonymousGames ?? [];
  const isActiveGameAnonymous = anonymousGames.includes(activeTab);
  const canFlagAnonymous =
    !teamSize &&
    round.bracket !== 'grand-final' &&
    activeTab > 0 &&
    !isActiveGameAnonymous &&
    assignments.every(
      (assignment) =>
        progress.units.find((unit) => unit.name === assignment.name)?.perGame[activeTab - 1] == null,
    );
  const entering = editable && tab !== 0;
  const inputsPerTeam = entering && !isActiveGameAnonymous ? scoredTeamSize(state) : undefined;
  // Best seed first until the Final is complete (as a room before its scores), then by result.
  const names = progress.complete
    ? progress.order.filter((name): name is string => Boolean(name))
    : seedOrder(
        state,
        roundIndex,
        assignments.map((entry) => entry.name),
      );
  return (
    <div className='flex flex-col gap-3'>
      {progress.race ? <RaceLine race={progress.race} state={state} /> : null}
      {editable && games > 1 ? (
        <GameTabs
          activeTab={activeTab}
          anonymousGames={anonymousGames}
          games={games}
          notNeeded={notNeeded}
          onTabChange={onTabChange}
          tab={tab}
          totalLabel={isMatchRound(round) ? 'Wins' : 'Total'}
        />
      ) : null}
      {entering ? (
        <div className='flex flex-wrap items-center gap-2'>
          <span className='text-xs font-extrabold tracking-[0.05em] text-primary uppercase'>
            Game {activeTab} — enter scores
          </span>
          {canFlagAnonymous || isActiveGameAnonymous ? (
            <Button
              onClick={() =>
                app.updateState((current) =>
                  isActiveGameAnonymous
                    ? unflagFinalGameAnonymous(current, activeTab)
                    : flagFinalGameAnonymous(current, activeTab),
                )
              }
              size='sm'
              variant={isActiveGameAnonymous ? 'warning' : 'secondary'}
            >
              {isActiveGameAnonymous ? '🎭 Anonymous — click to undo' : '🎭 Make anonymous'}
            </Button>
          ) : null}
        </div>
      ) : null}
      <RoomFrame
        matchTag={roundMatchTag(state, roundIndex)}
        presenceField={FINAL_SCORES_FIELD}
        title={namesItsRooms(round) ? roomTitle(round, 0) : null}
      >
        <div className={scrollableCardClass}>
          <div className={scrollableRowsClass}>
            <GamesHeader columns={columns} label={showsWins ? 'WINS' : 'TOTAL'} points={false} />
            {names.map((name, index) => {
              const unit = progress.units.find((entry) => entry.name === name);
              if (!unit) return null;
              return (
                <FinalRow
                  columns={columns}
                  complete={progress.complete}
                  entryAnonymous={isActiveGameAnonymous}
                  entryGame={entering ? activeTab : 0}
                  entryNotNeeded={notNeeded.includes(activeTab)}
                  followed={followed === name}
                  index={index}
                  inputsPerTeam={inputsPerTeam}
                  key={name}
                  manual={Boolean(assignments.find((entry) => entry.name === name)?.manual)}
                  name={name}
                  perGame={unit.perGame.map((score, game) => (notNeeded.includes(game + 1) ? null : score))}
                  roundIndex={roundIndex}
                  state={state}
                  team={teamInRound(state, name, roundIndex)}
                  teamSize={teamSize}
                  showsWins={showsWins}
                  total={showsWins ? unit.wins : unit.total}
                  winsNeeded={unit.needed}
                />
              );
            })}
          </div>
        </div>
      </RoomFrame>
    </div>
  );
}
