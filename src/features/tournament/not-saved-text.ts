import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { canCorrectRoom } from '../../domain/tournament/past-room-corrections';
import { unitDisplay } from '../../domain/tournament/roster';
import { parseScoreKey } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import type { GivenUpReport } from '../sync/live-sync';
import type { LostScore } from '../sync/pending-edits';
import { parseFinalKey } from '../sync/score-seats';
import { destinationLabel } from './components/exit-text';
import { namesItsRooms, roomTitle } from './components/room-title';

/** The texts of the notice about what was not saved: a newer tournament would not take it, or its box closed. */

export interface NotSavedSection {
  heading: string;
  /** One per lost score. */
  lines: string[];
  footer?: string;
}

const closedHeading = (round: string) =>
  `Not saved: ${round} is no longer in play, another admin moved the tournament on.`;
const movedHeading = (round: string) => `Not saved: another admin changed who plays where in ${round}.`;
const DROPPED =
  'Your last change was not saved: another admin changed the tournament at the same moment. Check the page and do it again.';
/** Before the start the Players tab may already have rewritten the roster box in Setup. */
const DROPPED_BEFORE_START = `${DROPPED} Check the roster box in Setup too.`;
const CORRECT_IT = 'Use ✎ on the room to correct it.';
const FINISHED = 'Not saved: the tournament was finished before this was saved.';
const REOPEN = 'Reopen the tournament to enter it.';
const BOX_CLOSED = 'Not saved: the box closed before the score was saved.';
const SET_BACK = 'Not saved: the connection failed while a score was being changed back.';
const REPLACED = 'Not saved: the connection failed, and another admin changed the score meanwhile.';
const CHECK_SCORE = 'Check the score, and enter it again if it is wrong.';

/** Where the box of a lost score stood; `room` is 1-based and `position` null in the Final. */
function placeOf(state: TournamentState, key: string) {
  const seat = parseScoreKey(key);
  if (seat) return seat;
  const final = parseFinalKey(key);
  return {
    roundIndex: state.rounds.findIndex((round) => round.isFinal),
    room: 1,
    position: null,
    game: final?.game ?? null,
  };
}

/** Who it was typed for: the unit, and the member of a member's box. */
function typedFor(state: TournamentState, { key, unit, member }: LostScore): string {
  if (unit !== null) return [unitDisplay(state, unit).label, member].filter(Boolean).join(', ');
  const position = parseScoreKey(key)?.position;
  // A Final's key that names no finalist holds the alias of an anonymous one.
  return position === undefined ? (parseFinalKey(key)?.unit ?? key) : `Seat ${position + 1}`;
}

/** "Room B, Team Rocket, Ana G2: 40": the room where rooms go by name, the game where there are several. */
function scoreLine(state: TournamentState, lost: LostScore): string {
  const { roundIndex, room, game } = placeOf(state, lost.key);
  const round = state.rounds[roundIndex];
  const roomName = round && namesItsRooms(round) ? `${roomTitle(round, room - 1)}, ` : '';
  const gameName = game !== null && (round?.numGames ?? 1) > 1 ? ` G${game}` : '';
  return `${roomName}${typedFor(state, lost)}${gameName}: ${lost.value ?? 'emptied'}`;
}

/** The section one lost score goes under. */
function sectionOf(state: TournamentState, lost: LostScore, dropped: string): NotSavedSection {
  const lines = [scoreLine(state, lost)];
  if (lost.reason === 'round-not-opened') return { heading: dropped, lines };
  if (lost.reason === 'finished') return { heading: FINISHED, lines, footer: REOPEN };
  if (lost.reason === 'box-closed') return { heading: BOX_CLOSED, lines };
  if (lost.reason === 'replaced') return { heading: REPLACED, lines, footer: CHECK_SCORE };
  if (lost.reason === 'set-back') return { heading: SET_BACK, lines, footer: CHECK_SCORE };
  const { roundIndex, room } = placeOf(state, lost.key);
  const round = destinationLabel(roundIndex, bracketRoundLabels(state));
  if (lost.reason === 'seat-changed') return { heading: movedHeading(round), lines };
  const footer = canCorrectRoom(state, roundIndex, room) ? CORRECT_IT : undefined;
  return { heading: closedHeading(round), lines, footer };
}

/** `shown` with `more` added: lines go under the heading they share, and none is listed twice. */
export function addSections(shown: NotSavedSection[], more: NotSavedSection[]): NotSavedSection[] {
  return more.reduce((sections, section) => {
    const same = sections.find((entry) => entry.heading === section.heading);
    if (!same) return [...sections, section];
    const merged = {
      heading: same.heading,
      lines: [...new Set([...same.lines, ...section.lines])],
      footer: same.footer ?? section.footer,
    };
    return sections.map((entry) => (entry === same ? merged : entry));
  }, shown);
}

export function notSavedSections({ lateScores, changeDropped, state }: GivenUpReport): NotSavedSection[] {
  const dropped = state.started ? DROPPED : DROPPED_BEFORE_START;
  const sections = lateScores.map((lost) => sectionOf(state, lost, dropped));
  if (changeDropped) sections.push({ heading: dropped, lines: [] });
  return addSections([], sections);
}
