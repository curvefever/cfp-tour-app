import { computeLuckyLoserStandings } from '../../domain/tournament/advancement';
import { bestPlaceChoice, poolingPlaceBestText } from '../../domain/tournament/best-place';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { decidedByFairCut, fairCutRace } from '../../domain/tournament/fair-cut';
import { lateJoinersOf } from '../../domain/tournament/late-joiners';
import { cn } from '../../components/ui';
import { raceIsRecord } from '../../domain/tournament/race-record';
import { isCurrentRound } from '../../domain/tournament/round-columns';
import { unitDisplay } from '../../domain/tournament/roster';
import type { TournamentState } from '../../domain/tournament/types';
import { ordinal } from '../../lib/ordinal';
import {
  formatTieBreak,
  formatTieBreakPrecise,
  sharesWholePercent,
} from '../tournament/components/standings-text';
import { RaceCandidateRow, raceViewOf } from './RaceCandidateRow';
import { RecordedPicks } from './RaceFate';
import { spareCutText } from './spare-cut-text';
import { roomsStillPlaying, stillPlayingText } from './still-playing';

/** Whether a round's race box shows: while the round is in play as the live race, once it is sent on as the record of who went on. */
function showsRace(state: TournamentState, roundIndex: number): boolean {
  return isCurrentRound(state, roundIndex) || raceIsRecord(state, roundIndex);
}

/**
 * Whether the round has a lucky-loser race to show: an elimination round with stored lucky-loser spots, or any round
 * the fair cut decides (it can have spots that the stored `luckyCount` does not, e.g. 2v2v2v2 37 round 1). It stays
 * under the round's rooms after the round is sent on.
 */
export function showsLuckyRace(state: TournamentState, roundIndex: number): boolean {
  const round = state.rounds[roundIndex];
  return (
    (round.luckyCount > 0 || decidedByFairCut(state, roundIndex)) &&
    !round.isNoElim &&
    showsRace(state, roundIndex)
  );
}

/**
 * The lucky-loser race of a round, under its rooms: how many spots there are, the candidates by their share of
 * their room total (the best first), and which rooms are still being played. How it works is explained in the
 * "?" box, not here.
 */
export function LuckyLoserStandingsPanel({
  state,
  roundIndex,
}: {
  state: TournamentState;
  roundIndex: number;
}) {
  const cut = fairCutRace(state, roundIndex);
  if (cut) return <FairCutRacePanel state={state} roundIndex={roundIndex} race={cut} />;
  const standings = computeLuckyLoserStandings(state, roundIndex);
  if (!standings?.length) return null;
  const spots = state.rounds[roundIndex].luckyCount;
  const sharesPercent = sharesWholePercent(
    standings.map((entry) => ({ points: null, share: entry.hasPoints ? entry.share : null })),
  );
  const race = raceViewOf(state, roundIndex);
  const playing = race.fateOf ? '' : stillPlayingText(roomsStillPlaying(state, roundIndex));
  return (
    <div className='flex flex-col gap-1.5 rounded-xs bg-cfp-game-deep px-3 py-2.5 outline-2 outline-dashed outline-cfp-green-dim'>
      <div className='text-[13px] font-extrabold tracking-[0.05em] text-cfp-green'>
        ★ LUCKY LOSER RACE · {spots} {spots === 1 ? 'SPOT' : 'SPOTS'}
      </div>
      {standings.map((entry, index) => (
        <RaceCandidateRow
          key={entry.name}
          name={entry.name}
          number={index + 1}
          race={race}
          room={entry.room}
          roundIndex={roundIndex}
          state={state}
        >
          <ShareCell hasShare={entry.hasPoints} share={entry.share} underlined={sharesPercent[index]} />
        </RaceCandidateRow>
      ))}
      <RecordedPicks
        state={state}
        roundIndex={roundIndex}
        candidates={standings.map((entry) => entry.name)}
        fateOf={race.fateOf}
      />
      {playing ? <div className='text-[13px] text-muted'>{playing}</div> : null}
    </div>
  );
}

/** Whether the round has a best of a place: its race is shown in play and, as the record, after the round is sent on. */
export function showsBestPlaceRace(state: TournamentState, roundIndex: number): boolean {
  return Boolean(state.rounds[roundIndex]?.waterfallBest) && showsRace(state, roundIndex);
}

/**
 * The race of a round's best of a place, under its rooms: how many units of the place go and where, then the
 * candidates in the order the round will choose them (the organiser's pick first), each with its room and its score
 * relative to the room's average. A room with no points has no share to show. A line ranked by pooling place says so
 * in words and shows each candidate's pooling place instead of a share. The "?" box explains the rule.
 */
export function BestPlaceRacePanel({ state, roundIndex }: { state: TournamentState; roundIndex: number }) {
  const round = state.rounds[roundIndex];
  const best = round?.waterfallBest;
  const candidates = bestPlaceChoice(state, roundIndex)?.candidates ?? [];
  if (!best || candidates.length === 0) return null;
  const goesTo = bracketRoundLabels(state)[best.destination]?.label ?? `Round ${best.destination + 1}`;
  const roomsOfTwo = round.rooms.every((size) => size === 2);
  const sharesPercent = sharesWholePercent(
    candidates.map((entry) => ({ points: null, share: entry.hasPoints ? entry.share : null })),
  );
  const race = raceViewOf(state, roundIndex);
  const playing = race.fateOf ? '' : stillPlayingText(roomsStillPlaying(state, roundIndex));
  return (
    <div className='flex flex-col gap-1.5 rounded-xs bg-cfp-game-deep px-3 py-2.5 outline-2 outline-dashed outline-cfp-green-dim'>
      <div className='text-[13px] font-extrabold tracking-[0.05em] text-cfp-green'>
        ★ BEST {ordinal(best.place).toUpperCase()} · {best.count} {best.count === 1 ? 'SPOT' : 'SPOTS'} →{' '}
        {goesTo}
      </div>
      {best.byPoolingPlace ? (
        <div className='text-[13px] text-muted'>{capitalised(poolingPlaceBestText(best, roomsOfTwo))}.</div>
      ) : null}
      {candidates.map((entry, index) => (
        <RaceCandidateRow
          key={entry.name}
          name={entry.name}
          number={index + 1}
          race={race}
          room={entry.room}
          roundIndex={roundIndex}
          state={state}
        >
          {best.byPoolingPlace ? (
            <PoolingPlaceCell place={entry.poolingPlace} />
          ) : (
            <ShareCell hasShare={entry.hasPoints} share={entry.share} underlined={sharesPercent[index]} />
          )}
        </RaceCandidateRow>
      ))}
      <RecordedPicks
        state={state}
        roundIndex={roundIndex}
        candidates={candidates.map((entry) => entry.name)}
        fateOf={race.fateOf}
      />
      {playing ? <div className='text-[13px] text-muted'>{playing}</div> : null}
    </div>
  );
}

/** A candidate's share of its room's average ("79%"), a dash for a room with no points; dotted when it shows a rounded whole percent. */
function ShareCell({
  hasShare,
  share,
  underlined,
}: {
  hasShare: boolean;
  share: number;
  underlined: boolean | undefined;
}) {
  return (
    <span
      className={cn('w-11 shrink-0 text-right font-extrabold', underlined && 'underline decoration-dotted')}
      title={hasShare ? formatTieBreakPrecise(share) : undefined}
    >
      {hasShare ? formatTieBreak(share) : '—'}
    </span>
  );
}

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A candidate's pooling place in the race of a line ranked by pooling place ("#3"), or a dash when the exit did not rank it. */
function PoolingPlaceCell({ place }: { place: number | undefined }) {
  return (
    <span
      className='w-11 shrink-0 text-right font-extrabold'
      title={place === undefined ? undefined : `Pooling place ${place}`}
    >
      {place === undefined ? '—' : `#${place}`}
    </span>
  );
}

function spotsText(minSpots: number, maxSpots: number): string {
  const range = minSpots === maxSpots ? `${maxSpots}` : `${minSpots}–${maxSpots}`;
  return `${range} ${maxSpots === 1 ? 'SPOT' : 'SPOTS'}`;
}

/**
 * The lucky-loser race under the fair cut with several room sizes: one list per size that has spots (the largest
 * first), each unit with its share of its room total, the unit in line for a spare cut tagged, and under the lists
 * the spare cut as it stands. The "?" box explains the rule.
 */
function FairCutRacePanel({
  state,
  roundIndex,
  race: cut,
}: {
  state: TournamentState;
  roundIndex: number;
  race: NonNullable<ReturnType<typeof fairCutRace>>;
}) {
  const race = raceViewOf(state, roundIndex);
  const { fateOf } = race;
  const playing = fateOf ? '' : stillPlayingText(roomsStillPlaying(state, roundIndex));
  const label = (name: string) => unitDisplay(state, name).label;
  const round = state.rounds[roundIndex];
  const spare = spareCutText(cut.spareCuts, label, round.bracket === 'winners' && round.losersTo != null);
  if (cut.groups.length === 0) return null;
  return (
    <div className='flex flex-col gap-1.5 rounded-xs bg-cfp-game-deep px-3 py-2.5 outline-2 outline-dashed outline-cfp-green-dim'>
      {cut.groups.map((group) => {
        const sharesPercent = sharesWholePercent(
          group.units.map((entry) => ({ points: null, share: entry.hasPoints ? entry.relative : null })),
        );
        return (
          <div className='flex flex-col gap-1.5' key={group.size}>
            <div className='text-[13px] font-extrabold tracking-[0.05em] text-cfp-green'>
              ★ {group.rooms === 1 ? 'ROOM' : 'ROOMS'} OF {group.size} ·{' '}
              {spotsText(group.minSpots, group.maxSpots)}
            </div>
            {group.units.map((entry, index) => (
              <RaceCandidateRow
                key={entry.name}
                name={entry.name}
                number={index + 1}
                race={race}
                room={entry.room}
                roundIndex={roundIndex}
                spareCut={entry.spareCut}
                state={state}
              >
                <ShareCell
                  hasShare={entry.hasPoints}
                  share={entry.relative}
                  underlined={sharesPercent[index]}
                />
              </RaceCandidateRow>
            ))}
          </div>
        );
      })}
      <RecordedPicks
        state={state}
        roundIndex={roundIndex}
        candidates={cut.groups.flatMap((group) => group.units.map((entry) => entry.name))}
        fateOf={fateOf}
      />
      {spare && !fateOf ? <div className='text-[13px] text-cfp-text-soft'>{spare}</div> : null}
      {playing ? <div className='text-[13px] text-muted'>{playing}</div> : null}
    </div>
  );
}

/**
 * The units added while a pooling round is in play, on the next round's column before Next Round draws them in:
 * in add order, with no room and no score. Nothing once the next round is drawn or the round in play is not a
 * pooling round (the helper is empty then).
 */
export function JoiningPanel({ state }: { state: TournamentState }) {
  const names = lateJoinersOf(state, state.curRound);
  if (!names.length) return null;
  return (
    <div className='flex flex-col gap-1.5 rounded-xs bg-cfp-game-deep px-3 py-2.5 outline-2 outline-dashed outline-cfp-green-dim'>
      <div className='text-[13px] font-extrabold tracking-[0.05em] text-cfp-green'>JOINING THIS ROUND</div>
      {names.map((name) => (
        <div className='min-w-0 wrap-break-word text-[15px] font-bold' key={name}>
          {unitDisplay(state, name).label}
        </div>
      ))}
    </div>
  );
}
