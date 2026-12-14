import { clearAbsenceAnswer } from './absence-answers';
import { answerOf, handMarkedMembersInPlay, zeroScoresInPlay } from './absences';
import { getAllColumnTies, type TournamentTieCluster } from './advancement';
import { takeBackTieDecision } from './score-edits';
import { heldTieDecision } from './scoring';
import type { AbsenceAnswer, TournamentState } from './types';

/** What the organiser decided in the rounds in play and can still take back: a tie's picks or shared place, an answer to an absence question. */

export interface TieDecisionInPlay {
  kind: 'tie';
  key: string;
  tie: TournamentTieCluster;
  /** The units picked to rank next, in order. */
  ranked: string[];
  /** The units sharing the next place (empty unless shared). */
  shared: string[];
}

export interface AbsenceDecisionInPlay {
  kind: 'absence';
  /** The score key answered, or the hand mark's key. */
  key: string;
  answer: AbsenceAnswer;
  roundIndex: number;
  room: number;
  /** The unit's key (a player's name or a team id). */
  unit: string;
  /** Set when the answer is for a member of a team (a member's score, or a hand mark in a team with one score). */
  memberIndex?: number;
}

export type DecisionInPlay = TieDecisionInPlay | AbsenceDecisionInPlay;

function tieDecisions(state: TournamentState): TieDecisionInPlay[] {
  return Object.entries(getAllColumnTies(state)).flatMap(([key, tie]) => {
    const { ranked, shared } = heldTieDecision(state, key, tie);
    return ranked.length > 0 || shared.length > 0 ? [{ kind: 'tie' as const, key, tie, ranked, shared }] : [];
  });
}

/** The answers to the 0s still standing in the rounds in play, then the hand marks of members of teams with one score. */
function absenceDecisions(state: TournamentState): AbsenceDecisionInPlay[] {
  const answered = zeroScoresInPlay(state).flatMap((room) =>
    room.questions.flatMap((question) => {
      const answer = answerOf(state, question.key);
      if (answer === undefined) return [];
      const { key, roundIndex, room: roomNumber, unit, memberIndex } = question;
      return [
        {
          kind: 'absence' as const,
          key,
          answer,
          roundIndex,
          room: roomNumber,
          unit,
          ...(memberIndex === undefined ? {} : { memberIndex }),
        },
      ];
    }),
  );
  const marked = handMarkedMembersInPlay(state)
    .filter((mark) => !answered.some((entry) => entry.key === mark.key))
    .map(({ key, roundIndex, room, unit, memberIndex }) => ({
      kind: 'absence' as const,
      key,
      answer: 'absent' as const,
      roundIndex,
      room,
      unit,
      memberIndex,
    }));
  return [...answered, ...marked];
}

/**
 * The decisions the organiser made in the rounds in play, ties first (in the order of the tie cards), then the absence
 * answers (by round and room). A decision of a round already sent on is not listed, nor an answer whose score is no
 * longer 0. A partly decided tie counts.
 */
export function decisionsInPlay(state: TournamentState): DecisionInPlay[] {
  return [...tieDecisions(state), ...absenceDecisions(state)];
}

/** Takes one decision back, so its card or question is asked again. */
export function takeBackDecision(state: TournamentState, decision: DecisionInPlay): TournamentState {
  return decision.kind === 'tie'
    ? takeBackTieDecision(state, decision.key)
    : clearAbsenceAnswer(state, decision.key);
}
