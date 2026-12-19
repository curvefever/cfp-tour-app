import { describe, expect, it, vi } from 'vitest';
import { marshalForFirebase, unmarshalFromFirebase } from '../../features/sync/firebase-marshal';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import {
  normalizeActiveTab,
  normalizeLiveTournamentState,
  normalizePersistedSetup,
  parseLiveEnvelope,
  serializeLiveEnvelope,
} from './live-state';

const fixedIds = { tournamentId: vi.fn(() => 'minted-id') };

describe('normalizeLiveTournamentState', () => {
  it('fills in missing fields with the default state', () => {
    const state = normalizeLiveTournamentState({ title: 'My Cup' }, fixedIds);
    expect(state.title).toBe('My Cup');
    expect(state.scores).toEqual({});
    expect(state.curRound).toBe(0);
  });

  it('reads a tournament stored without confirmations back with an empty map', () => {
    expect(normalizeLiveTournamentState({ title: 'Old Cup' }, fixedIds).confirmations).toEqual({});
  });

  it('reads the stored empty-map marker back as an empty map, and a filled map as it was', () => {
    const empty = unmarshalFromFirebase({ title: 'Cup', confirmations: { __ffaEmptyObject: true } });
    expect(normalizeLiveTournamentState(empty, fixedIds).confirmations).toEqual({});
    const filled = unmarshalFromFirebase(marshalForFirebase({ title: 'Cup', confirmations: { Ann: true } }));
    expect(normalizeLiveTournamentState(filled, fixedIds).confirmations).toEqual({ Ann: true });
  });

  it('reads a tournament stored without the members who left after playing back with an empty list', () => {
    expect(normalizeLiveTournamentState({ title: 'Old Cup' }, fixedIds).membersWhoLeftAfterPlaying).toEqual(
      [],
    );
  });

  it('reads a tournament stored without the member changes back with none, and a stored record as it was (a vacant slot has no "before")', () => {
    expect(normalizeLiveTournamentState({ title: 'Old Cup' }, fixedIds).memberChanges).toEqual({});
    const record = {
      t1: [
        { round: 2, slot: 1, before: { name: 'Ann' } },
        { round: 3, slot: 0 },
      ],
    };
    const stored = unmarshalFromFirebase(marshalForFirebase({ title: 'Cup', memberChanges: record }));
    expect(normalizeLiveTournamentState(stored, fixedIds).memberChanges).toEqual(record);
  });

  it('keeps the lifecycle, info and annotations of a stored tournament', () => {
    const stored = {
      lifecycle: { status: 'published', testRun: false, createdAt: 5, finishedAt: null },
      info: { scheduledAt: 1_790_000_000_000, rulesText: 'No pause', screenshots: ['a1'] },
      annotations: [{ text: 'Rematch in room 3', timestamp: '2026-10-18T20:10:00Z' }],
    };
    const state = normalizeLiveTournamentState({ title: 'My Cup', ...stored }, fixedIds);
    expect(state.lifecycle).toEqual(stored.lifecycle);
    expect(state.info).toEqual(stored.info);
    expect(state.annotations).toEqual(stored.annotations);
  });

  it('leaves them absent on a tournament stored before they existed', () => {
    const state = normalizeLiveTournamentState({ title: 'Old Cup' }, fixedIds);
    expect(state.lifecycle).toBeUndefined();
    expect(state.info).toBeUndefined();
    expect(state.annotations).toBeUndefined();
  });

  it('keeps the points version through the Firebase round trip, and leaves it absent on a tournament stored without it', () => {
    const stored = (gamemodeConfig: object) =>
      normalizeLiveTournamentState(
        unmarshalFromFirebase(marshalForFirebase({ title: 'Cup', gamemodeConfig })),
        fixedIds,
      );
    expect(stored({ scoring: 'fairpoints', pointsVersion: 2 }).gamemodeConfig.pointsVersion).toBe(2);
    expect(stored({ scoring: 'fairpoints' }).gamemodeConfig.pointsVersion).toBeUndefined();
  });

  it('keeps the rules version through the Firebase round trip, and leaves it absent on a tournament stored without it', () => {
    const stored = (gamemodeConfig: object) =>
      normalizeLiveTournamentState(
        unmarshalFromFirebase(marshalForFirebase({ title: 'Cup', gamemodeConfig })),
        fixedIds,
      );
    expect(stored({ scoring: 'fairpoints', rulesVersion: 1 }).gamemodeConfig.rulesVersion).toBe(1);
    expect(stored({ scoring: 'fairpoints' }).gamemodeConfig.rulesVersion).toBeUndefined();
  });

  it('keeps the room sizes, the last resorts in order, through the Firebase round trip', () => {
    const roomSize = { min: 6, max: 8, ideal: 8, lastResort: [5, 9, 4, 10] };
    const stored = normalizeLiveTournamentState(
      unmarshalFromFirebase(marshalForFirebase({ title: 'Cup', gamemodeConfig: { roomSize } })),
      fixedIds,
    );
    expect(stored.gamemodeConfig.roomSize).toEqual(roomSize);
  });

  it('pads player/reserve member arrays to teamSize for a team format', () => {
    const state = normalizeLiveTournamentState(
      {
        gameFormat: 'team-2v2v2v2',
        players: [{ name: 'Team A', members: ['P1'] }],
        reserves: [{ name: 'Team B', members: [] }],
      },
      fixedIds,
    );
    expect(state.players).toEqual([{ name: 'Team A', members: ['P1', null] }]);
    expect(state.reserves).toEqual([{ name: 'Team B', members: [null, null] }]);
  });

  it('leaves players/reserves untouched for a non-team format', () => {
    const players = [{ name: 'Solo Player' }];
    const state = normalizeLiveTournamentState({ gameFormat: 'ffa-individual', players }, fixedIds);
    expect(state.players).toEqual(players);
  });

  it('mints a tournamentId only when rounds is non-empty and no id is already set', () => {
    fixedIds.tournamentId.mockClear();
    const withRounds = normalizeLiveTournamentState(
      { rounds: [{ rooms: [2] }], tournamentId: null },
      fixedIds,
    );
    expect(withRounds.tournamentId).toBe('minted-id');
    expect(fixedIds.tournamentId).toHaveBeenCalledTimes(1);
  });

  it('does not mint a tournamentId when rounds is empty', () => {
    fixedIds.tournamentId.mockClear();
    const state = normalizeLiveTournamentState({ rounds: [], tournamentId: null }, fixedIds);
    expect(state.tournamentId).toBeNull();
    expect(fixedIds.tournamentId).not.toHaveBeenCalled();
  });

  it('keeps an existing tournamentId and does not mint a new one', () => {
    fixedIds.tournamentId.mockClear();
    const state = normalizeLiveTournamentState(
      { rounds: [{ rooms: [2] }], tournamentId: 'already-set' },
      fixedIds,
    );
    expect(state.tournamentId).toBe('already-set');
    expect(fixedIds.tournamentId).not.toHaveBeenCalled();
  });

  it('treats a non-object input as an empty envelope', () => {
    const state = normalizeLiveTournamentState('not-an-object', fixedIds);
    expect(state).toEqual(createDefaultTournamentState());
  });
});

describe('normalizePersistedSetup', () => {
  it('restores every known field independently from raw', () => {
    const setup = normalizePersistedSetup({ scheduleLogic: 'double-elimination', groupSize: '8' });
    expect(setup.scheduleLogic).toBe('double-elimination');
    expect(setup.groupSize).toBe('8');
    expect(setup.qualAdv).toBe(createDefaultSetup().qualAdv);
  });

  it('uses an explicit poolingPhase when present', () => {
    const setup = normalizePersistedSetup({ poolingPhase: 'group-stage', qual: 'yes' });
    expect(setup.poolingPhase).toBe('group-stage');
  });

  it('falls back to none when neither poolingPhase nor the legacy qual flag is present', () => {
    const setup = normalizePersistedSetup({});
    expect(setup.poolingPhase).toBe('none');
  });

  it('treats a non-object input as an empty envelope', () => {
    expect(normalizePersistedSetup(null)).toEqual(createDefaultSetup());
  });
});

describe('normalizeActiveTab', () => {
  it('passes through every known tab', () => {
    for (const tab of ['tournaments', 'info', 'admin', 'bracket', 'standings', 'rankings']) {
      expect(normalizeActiveTab(tab)).toBe(tab);
    }
  });

  it('falls back to bracket for an unknown or non-string value', () => {
    expect(normalizeActiveTab('not-a-tab')).toBe('bracket');
    expect(normalizeActiveTab(null)).toBe('bracket');
    expect(normalizeActiveTab(42)).toBe('bracket');
  });
});

describe('parseLiveEnvelope / serializeLiveEnvelope', () => {
  it('round-trips a valid envelope', () => {
    const envelope = {
      T: createDefaultTournamentState({ title: 'Round Trip Cup' }),
      setup: createDefaultSetup(),
      activeTab: 'rankings' as const,
    };
    const parsed = parseLiveEnvelope(serializeLiveEnvelope(envelope), fixedIds);
    expect(parsed.T.title).toBe('Round Trip Cup');
    expect(parsed.activeTab).toBe('rankings');
  });

  it('lets a malformed-JSON SyntaxError propagate uncaught', () => {
    expect(() => parseLiveEnvelope('not json', fixedIds)).toThrow(SyntaxError);
  });

  it('throws a TypeError for valid JSON that is not a top-level object', () => {
    expect(() => parseLiveEnvelope('[1,2,3]', fixedIds)).toThrow(TypeError);
    expect(() => parseLiveEnvelope('"just a string"', fixedIds)).toThrow(TypeError);
    expect(() => parseLiveEnvelope('null', fixedIds)).toThrow(TypeError);
  });
});
