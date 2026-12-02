/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';

// Mock pdfjs-dist & its asset ?url import for pure Node test runtime
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: vi.fn(),
}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: 'mock-worker.mjs',
}));
vi.mock('../src/lib/firebase', () => ({
  firebaseAuth: null,
  firebaseDb: null,
  isFirebaseConfigured: false,
  firebaseConfigError: null,
  missingFirebaseKeys: [],
}));
vi.mock('../src/services/rtdb', () => ({
  submitAccessRequest: vi.fn(),
}));

import {
  checkSquadQuotaGaps,
  generateRandomDraftOrder,
  getMinimumNextBid,
  validateBidPlacement,
  validateDraftPick,
  validateSaleCompletion,
} from '../src/domain/auctionEngine';
import { toCsv, validateBackupPayload } from '../src/domain/backupAndExport';
import {
  computeInningsStateFromBalls,
  computePointsTableAndNRR,
  computeTournamentPlayerStats,
  createBallEventDraft,
  evaluateRegulationMatchResult,
  evaluateSuperOverOutcome,
  isDismissalAllowedForExtra,
} from '../src/domain/cricketEngine';
import {
  DEFAULT_TOURNAMENT_CONFIG,
  generateFixturesForTournament,
  migrateTournamentRecord,
  normalizeTournamentConfig,
  validateScheduleMatchCounts,
} from '../src/domain/tournamentConfig';
import { mapFirebaseAuthError } from '../src/contexts/AuthContext';
import { TRANSLATIONS } from '../src/i18n/translations';
import {
  clearLocalFormDraft,
  clearOfflineScoringDraft,
  countPendingSyncItems,
  createOperationId,
  hasVersionConflict,
  listPendingOperations,
  loadLocalFormDraft,
  loadOfflineScoringDraft,
  removePendingOperation,
  saveLocalFormDraft,
  saveOfflineScoringDraft,
  upsertPendingOperation,
} from '../src/services/offlineRecovery';
import { parseStructuredLines } from '../src/services/pdfImport';
import type {
  AuctionSession,
  BallEvent,
  DraftOrderRound,
  Franchise,
  Innings,
  Match,
  Player,
  SquadEntry,
  Tournament,
} from '../src/types/pitchpro';

function makeTournament(overrides: Partial<Tournament> = {}): Tournament {
  return {
    id: 'tour_1',
    seasonId: 'season_2026',
    name: 'PitchPro Premier League',
    shortName: 'PPL',
    format: 'T20',
    venueCity: 'Guwahati',
    status: 'live',
    isPublished: true,
    createdBy: 'admin_1',
    createdAt: 1000,
    updatedAt: 1000,
    config: normalizeTournamentConfig({
      oversPerInnings: 20,
      maxOversPerBowler: 4,
      playingXI: 11,
      franchisePurseCap: 100000,
      baseBidIncrement: 5000,
      maxSquadSize: 15,
      maxOverseasPlayers: 2,
      roleQuotas: { batter: 1, bowler: 1, all_rounder: 1, wicket_keeper: 1 },
      nrrAllOutRule: true,
      allowSuperOver: true,
    }),
    ...overrides,
  };
}

function makeFranchise(id: string, shortCode: string, purseRemaining = 100000): Franchise {
  return {
    id,
    tournamentId: 'tour_1',
    name: `Franchise ${shortCode}`,
    shortCode,
    city: 'City',
    primaryColor: '#0A192F',
    secondaryColor: '#D4AF37',
    purseTotal: 100000,
    purseRemaining,
    maxSquadSize: 15,
    retainedCount: 0,
    status: 'active',
    createdAt: 1000,
    updatedAt: 1000,
  };
}

function makePlayer(
  id: string,
  fullName: string,
  role: Player['role'],
  basePrice = 10000,
  isOverseas = false
): Player {
  return {
    id,
    tournamentId: 'tour_1',
    playerCode: `PP26-${id}`,
    fullName,
    jerseyNumber: null,
    photoDataUrl: null,
    role,
    battingStyle: 'right_hand',
    bowlingStyle: role === 'bowler' ? 'right_arm_fast' : 'none',
    nationality: isOverseas ? 'Australia' : 'India',
    previousTeam: '',
    isOverseas,
    marqueeSet: 'Set A',
    basePrice,
    registrationStatus: 'approved',
    auctionStatus: 'registered',
    auctionRound: 1,
    soldToFranchiseId: null,
    soldPrice: null,
    stats: {
      matches: 0,
      runs: 0,
      wickets: 0,
      strikeRate: 0,
      economy: 0,
      highestScore: '0',
      bestBowling: '0/0',
    },
    importedFromPdf: false,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

describe('Batch 1 + Batch 2 Core Domain & Integration Tests', () => {
  it('verifies complete English, Hindi, and Assamese translations with zero missing keys', () => {
    const enKeys = Object.keys(TRANSLATIONS.en) as Array<keyof typeof TRANSLATIONS.en>;
    for (const lang of ['en', 'hi', 'as'] as const) {
      for (const key of enKeys) {
        expect(typeof TRANSLATIONS[lang][key]).toBe('string');
        expect(TRANSLATIONS[lang][key].trim().length).toBeGreaterThan(0);
      }
    }
    expect(TRANSLATIONS.hi.languageName).toBe('हिन्दी');
    expect(TRANSLATIONS.as.languageName).toBe('অসমীয়া');
  });

  it('applies exact default tournament rules and migrates legacy records safely', () => {
    expect(DEFAULT_TOURNAMENT_CONFIG.franchisePurseCap).toBe(100000);
    expect(DEFAULT_TOURNAMENT_CONFIG.playingXI).toBe(11);
    expect(DEFAULT_TOURNAMENT_CONFIG.pointsWin).toBe(2);
    expect(DEFAULT_TOURNAMENT_CONFIG.pointsLoss).toBe(0);
    expect(DEFAULT_TOURNAMENT_CONFIG.pointsTie).toBe(1);
    expect(DEFAULT_TOURNAMENT_CONFIG.pointsNoResult).toBe(1);

    const legacy = {
      id: 'legacy_t1',
      seasonId: 's1',
      name: 'Legacy Cup',
      shortName: 'LC',
      format: 'T20' as const,
      venueCity: 'Jorhat',
      status: 'active' as unknown as Tournament['status'],
      createdBy: 'admin_1',
      createdAt: 1,
      updatedAt: 1,
      config: { oversPerInnings: 10 } as Tournament['config'],
    };
    const migrated = migrateTournamentRecord(legacy);
    expect(migrated.isPublished).toBe(true);
    expect(migrated.config.oversPerInnings).toBe(10);
    expect(migrated.config.franchisePurseCap).toBe(100000);
    expect(migrated.config.extrasConfig.wideRuns).toBe(1);
  });

  it('parses player import rows with duplicate and missing-field warnings', () => {
    const existing = [makePlayer('p1', 'Riyan Das', 'batter')];
    const rows = parseStructuredLines(
      [
        'Name | Role | Nationality | Price',
        'Riyan Das | Batter | India | 15000',
        'Arjun Kalita | Bowler | India | 12000 | Set A | Right | Right Arm Fast | Guwahati | Club X',
        'Arjun Kalita | All Rounder | Australia | 20000',
      ],
      10000,
      existing
    );
    expect(rows).toHaveLength(3);
    expect(rows[0].isDuplicate).toBe(true);
    expect(rows[1].isDuplicate).toBe(false);
    expect(rows[2].isDuplicate).toBe(true); // duplicate within same batch
    expect(rows[0].warnings.some((w) => w.toLowerCase().includes('duplicate'))).toBe(true);
    expect(rows[0].warnings.some((w) => w.toLowerCase().includes('phone'))).toBe(true);
  });

  it('validates live open-auction bidding increments, purse limits, overseas caps, and sale completion', () => {
    const t = makeTournament();
    const fA = makeFranchise('fA', 'GUW', 30000);
    const p1 = makePlayer('p1', 'Player One', 'batter', 10000, true);
    const p2 = makePlayer('p2', 'Player Two', 'bowler', 10000, true);
    const p3 = makePlayer('p3', 'Player Three', 'all_rounder', 10000, true);
    const playerMap = new Map([
      [p1.id, p1],
      [p2.id, p2],
      [p3.id, p3],
    ]);

    const auction: AuctionSession = {
      id: 'auc_1',
      tournamentId: t.id,
      status: 'live',
      mode: 'open_auction',
      roundNumber: 1,
      lotNumber: 1,
      currentPlayerId: p3.id,
      currentBidAmount: 10000,
      highestBidderFranchiseId: null,
      highestBidderUserUid: null,
      countdownEndsAt: Date.now() + 30000,
      updatedBy: 'auc_1',
      updatedAt: Date.now(),
    };

    expect(getMinimumNextBid(auction, p3, t.config)).toBe(10000);
    // Overseas cap already full (2 overseas in squad)
    const twoOverseasSquad: SquadEntry[] = [
      { playerId: p1.id, franchiseId: fA.id, tournamentId: t.id, acquiredPrice: 10000, acquisitionType: 'auction', acquiredAt: 1 },
      { playerId: p2.id, franchiseId: fA.id, tournamentId: t.id, acquiredPrice: 10000, acquisitionType: 'auction', acquiredAt: 2 },
    ];
    const overseasBlocked = validateBidPlacement({
      auction,
      player: p3,
      franchise: fA,
      bidAmount: 10000,
      franchiseSquad: twoOverseasSquad,
      playerMap,
      config: t.config,
    });
    expect(overseasBlocked.valid).toBe(false);
    expect(overseasBlocked.reason).toContain('overseas');

    // Domestic player valid first bid
    const domestic = makePlayer('p4', 'Local Star', 'wicket_keeper', 10000, false);
    playerMap.set(domestic.id, domestic);
    const auctionDomestic: AuctionSession = { ...auction, currentPlayerId: domestic.id };
    expect(
      validateBidPlacement({
        auction: auctionDomestic,
        player: domestic,
        franchise: fA,
        bidAmount: 10000,
        franchiseSquad: twoOverseasSquad,
        playerMap,
        config: t.config,
      }).valid
    ).toBe(true);

    // Purse exceeded
    expect(
      validateBidPlacement({
        auction: auctionDomestic,
        player: domestic,
        franchise: fA,
        bidAmount: 35000,
        franchiseSquad: twoOverseasSquad,
        playerMap,
        config: t.config,
      }).valid
    ).toBe(false);

    // Sale completion check
    expect(
      validateSaleCompletion({
        player: domestic,
        franchise: fA,
        salePrice: 20000,
        franchiseSquad: twoOverseasSquad,
        playerMap,
        config: t.config,
      }).valid
    ).toBe(true);
  });

  it('enforces randomized draft order turns and squad role quota gap reporting', () => {
    const t = makeTournament();
    const f1 = makeFranchise('f1', 'F1', 100000);
    const f2 = makeFranchise('f2', 'F2', 100000);
    const order = generateRandomDraftOrder(['f1', 'f2'], () => 0.1);
    expect(order.franchiseOrder).toHaveLength(2);
    expect(new Set(order.franchiseOrder).size).toBe(2);

    const p1 = makePlayer('p1', 'Batter One', 'batter', 10000);
    const p2 = makePlayer('p2', 'Bowler One', 'bowler', 10000);
    const playerMap = new Map([
      [p1.id, p1],
      [p2.id, p2],
    ]);

    const draftRound: DraftOrderRound = {
      tournamentId: t.id,
      roundNumber: 1,
      status: 'active',
      franchiseOrder: ['f1', 'f2'],
      currentTurnIndex: 0,
      selections: {},
      seedNote: order.seedNote,
      publishedAt: 1000,
      updatedAt: 1000,
    };

    // Wrong turn blocked
    const wrongTurn = validateDraftPick({
      draftRound,
      franchise: f2,
      player: p1,
      franchiseSquad: [],
      playerMap,
      config: t.config,
    });
    expect(wrongTurn.valid).toBe(false);

    // Correct turn allowed
    const rightTurn = validateDraftPick({
      draftRound,
      franchise: f1,
      player: p1,
      franchiseSquad: [],
      playerMap,
      config: t.config,
    });
    expect(rightTurn.valid).toBe(true);

    // Squad role gap tracking
    const gaps = checkSquadQuotaGaps(
      [{ playerId: p1.id, franchiseId: f1.id, tournamentId: t.id, acquiredPrice: 10000, acquisitionType: 'draft', acquiredAt: 1 }],
      playerMap,
      t.config
    );
    expect(gaps.met).toBe(false);
    expect(gaps.gaps.batter).toBe(0);
    expect(gaps.gaps.bowler).toBe(1);
    expect(gaps.gaps.all_rounder).toBe(1);
    expect(gaps.gaps.wicket_keeper).toBe(1);
  });

  it('generates balanced round-robin fixtures and verifies match counts', () => {
    const t = makeTournament();
    const franchises = [makeFranchise('f1', 'T1'), makeFranchise('f2', 'T2'), makeFranchise('f3', 'T3'), makeFranchise('f4', 'T4')];
    const singleRR = generateFixturesForTournament({
      tournament: t,
      franchises,
      scheduleFormat: 'single_round_robin',
      startDate: '2026-05-01',
    });
    expect(singleRR).toHaveLength(6); // 4*3/2
    const check = validateScheduleMatchCounts(franchises, singleRR, 'single_round_robin');
    expect(check.valid).toBe(true);
    expect(check.expectedLeagueMatchesPerTeam).toBe(3);

    const doubleRR = generateFixturesForTournament({
      tournament: t,
      franchises,
      scheduleFormat: 'double_round_robin',
      startDate: '2026-05-01',
    });
    expect(doubleRR).toHaveLength(12);
    expect(validateScheduleMatchCounts(franchises, doubleRR, 'double_round_robin').valid).toBe(true);
  });

  it('enforces cricket scoring rules, dismissal legality, extras, maidens, and strike rotation', () => {
    expect(isDismissalAllowedForExtra('bowled', 'no_ball')).toBe(false);
    expect(isDismissalAllowedForExtra('bowled', 'wide')).toBe(false);
    expect(isDismissalAllowedForExtra('stumped', 'wide')).toBe(true);
    expect(isDismissalAllowedForExtra('run_out', 'no_ball')).toBe(true);

    const t = makeTournament();
    const inn: Innings = {
      id: 'inn1',
      matchId: 'm1',
      tournamentId: t.id,
      inningsNumber: 1,
      battingFranchiseId: 'f1',
      bowlingFranchiseId: 'f2',
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      maxBalls: 120,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0 },
      strikerId: 'bat1',
      nonStrikerId: 'bat2',
      currentBowlerId: 'bowl1',
      isSuperOver: false,
      isCompleted: false,
      allOut: false,
      updatedAt: 1000,
    };

    const balls: BallEvent[] = [];
    // 1) Wide ball (1 extra, 0 legal balls)
    balls.push(
      createBallEventDraft({
        id: 'b1',
        matchId: 'm1',
        tournamentId: t.id,
        innings: { ...inn, legalBalls: 0 },
        sequenceNumber: 1,
        strikerPlayerId: 'bat1',
        nonStrikerPlayerId: 'bat2',
        bowlerPlayerId: 'bowl1',
        runsBat: 0,
        extraType: 'wide',
        extraRuns: 1,
        isWicket: false,
        recordedByUid: 'sc1',
        config: t.config,
      })
    );
    // 2) No-ball + 4 runs (5 total, 0 legal balls)
    balls.push(
      createBallEventDraft({
        id: 'b2',
        matchId: 'm1',
        tournamentId: t.id,
        innings: { ...inn, legalBalls: 0 },
        sequenceNumber: 2,
        strikerPlayerId: 'bat1',
        nonStrikerPlayerId: 'bat2',
        bowlerPlayerId: 'bowl1',
        runsBat: 4,
        extraType: 'no_ball',
        extraRuns: 1,
        isWicket: false,
        recordedByUid: 'sc1',
        config: t.config,
      })
    );
    // 3) 1 run legal ball (rotates strike bat1 -> bat2)
    balls.push(
      createBallEventDraft({
        id: 'b3',
        matchId: 'm1',
        tournamentId: t.id,
        innings: { ...inn, legalBalls: 0 },
        sequenceNumber: 3,
        strikerPlayerId: 'bat1',
        nonStrikerPlayerId: 'bat2',
        bowlerPlayerId: 'bowl1',
        runsBat: 1,
        extraType: null,
        isWicket: false,
        recordedByUid: 'sc1',
        config: t.config,
      })
    );
    // 4) Leg-bye 2 (not charged to bowler!)
    balls.push(
      createBallEventDraft({
        id: 'b4',
        matchId: 'm1',
        tournamentId: t.id,
        innings: { ...inn, legalBalls: 1 },
        sequenceNumber: 4,
        strikerPlayerId: 'bat2',
        nonStrikerPlayerId: 'bat1',
        bowlerPlayerId: 'bowl1',
        runsBat: 0,
        extraType: 'leg_bye',
        extraRuns: 2,
        isWicket: false,
        recordedByUid: 'sc1',
        config: t.config,
      })
    );
    // 5) Bowled wicket on bat2
    balls.push(
      createBallEventDraft({
        id: 'b5',
        matchId: 'm1',
        tournamentId: t.id,
        innings: { ...inn, legalBalls: 2 },
        sequenceNumber: 5,
        strikerPlayerId: 'bat2',
        nonStrikerPlayerId: 'bat1',
        bowlerPlayerId: 'bowl1',
        runsBat: 0,
        extraType: null,
        isWicket: true,
        dismissalType: 'bowled',
        dismissedPlayerId: 'bat2',
        recordedByUid: 'sc1',
        config: t.config,
      })
    );

    const summary = computeInningsStateFromBalls(balls, {
      maxBalls: 120,
      maxWickets: 10,
      config: t.config,
    });
    expect(summary.runs).toBe(9); // 1(wd) + 5(nb+4) + 1 + 2(lb) + 0
    expect(summary.wickets).toBe(1);
    expect(summary.legalBalls).toBe(3);
    expect(summary.oversDisplay).toBe('0.3');
    expect(summary.batting.bat1.runs).toBe(5); // 4 + 1
    expect(summary.bowling.bowl1.runsConceded).toBe(7); // 1(wd) + 5(nb+4) + 1(bat) -> 2lb excluded!
    expect(summary.bowling.bowl1.wickets).toBe(1);
    expect(summary.fallOfWickets).toHaveLength(1);
    expect(summary.fallOfWickets[0].scoreRuns).toBe(9);
  });

  it('handles tied matches -> repeated Super Overs and strictly excludes Super Over runs from Points Table NRR', () => {
    const t = makeTournament();
    const f1 = makeFranchise('f1', 'GUW');
    const f2 = makeFranchise('f2', 'JOR');
    const fMap = new Map([
      [f1.id, f1],
      [f2.id, f2],
    ]);

    const match: Match = {
      id: 'm1',
      tournamentId: t.id,
      matchNumber: 1,
      stage: 'league',
      roundLabel: 'R1',
      homeFranchiseId: 'f1',
      awayFranchiseId: 'f2',
      venue: 'Guwahati',
      scheduledDate: '2026-05-01',
      scheduledTime: '19:30',
      scheduledAt: '2026-05-01 19:30',
      oversPerInnings: 20,
      powerplayOvers: 6,
      maxOversPerBowler: 4,
      status: 'live',
      assignedScorerUids: {},
      currentInningsNumber: 2,
      winnerFranchiseId: null,
      resultSummary: '',
      isScorecardLocked: false,
      createdAt: 1000,
      updatedAt: 1000,
    };

    const inn1: Innings = {
      id: 'inn1',
      matchId: 'm1',
      tournamentId: t.id,
      inningsNumber: 1,
      battingFranchiseId: 'f1',
      bowlingFranchiseId: 'f2',
      runs: 150,
      wickets: 10,
      legalBalls: 108, // all out in 18.0 overs -> nrrAllOutRule uses 120 balls (20 overs)!
      maxBalls: 120,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0 },
      strikerId: null,
      nonStrikerId: null,
      currentBowlerId: null,
      isSuperOver: false,
      isCompleted: true,
      allOut: true,
      updatedAt: 1000,
    };
    const inn2: Innings = {
      id: 'inn2',
      matchId: 'm1',
      tournamentId: t.id,
      inningsNumber: 2,
      battingFranchiseId: 'f2',
      bowlingFranchiseId: 'f1',
      runs: 150,
      wickets: 6,
      legalBalls: 120,
      maxBalls: 120,
      targetRuns: 151,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0 },
      strikerId: null,
      nonStrikerId: null,
      currentBowlerId: null,
      isSuperOver: false,
      isCompleted: true,
      allOut: false,
      updatedAt: 1000,
    };

    const regEval = evaluateRegulationMatchResult({
      innings1: inn1,
      innings2: inn2,
      match,
      franchisesById: fMap,
      config: t.config,
    });
    expect(regEval.requiresSuperOver).toBe(true);
    expect(regEval.status).toBe('super_over');

    // Super Over #1 tied -> triggers another Super Over
    const so1Eval = evaluateSuperOverOutcome(
      {
        matchId: 'm1',
        tournamentId: t.id,
        superOverNumber: 1,
        firstBattingFranchiseId: 'f2',
        secondBattingFranchiseId: 'f1',
        innings1Runs: 12,
        innings1Wickets: 1,
        innings1LegalBalls: 6,
        innings2Runs: 12,
        innings2Wickets: 0,
        innings2LegalBalls: 6,
        status: 'active',
        winnerFranchiseId: null,
        summary: 'Active',
        updatedAt: 1000,
      },
      fMap,
      true
    );
    expect(so1Eval.status).toBe('tied');

    // Super Over #2 decided -> f1 wins!
    const so2Eval = evaluateSuperOverOutcome(
      {
        matchId: 'm1',
        tournamentId: t.id,
        superOverNumber: 2,
        firstBattingFranchiseId: 'f1',
        secondBattingFranchiseId: 'f2',
        innings1Runs: 18,
        innings1Wickets: 0,
        innings1LegalBalls: 6,
        innings2Runs: 14,
        innings2Wickets: 2,
        innings2LegalBalls: 6,
        status: 'active',
        winnerFranchiseId: null,
        summary: 'Active',
        updatedAt: 1000,
      },
      fMap,
      true
    );
    expect(so2Eval.status).toBe('completed');
    expect(so2Eval.winnerFranchiseId).toBe('f1');

    // Compute Points & NRR including Super Over inning in array to prove exclusion, PLUS an abandoned match
    const completedM1: Match = {
      ...match,
      status: 'completed',
      winnerFranchiseId: 'f1',
    };
    const abandonedM2: Match = {
      ...match,
      id: 'm2',
      matchNumber: 2,
      status: 'abandoned',
    };
    const superOverInningFake: Innings = {
      ...inn1,
      id: 'so_inn',
      inningsNumber: 3,
      isSuperOver: true,
      superOverNumber: 1,
      runs: 99,
      legalBalls: 6,
    };

    const table = computePointsTableAndNRR({
      tournament: t,
      franchises: [f1, f2],
      matches: [completedM1, abandonedM2],
      inningsByMatch: {
        m1: [inn1, inn2, superOverInningFake],
      },
    });
    const rowF1 = table.find((r) => r.franchiseId === 'f1')!;
    const rowF2 = table.find((r) => r.franchiseId === 'f2')!;
    expect(rowF1.points).toBe(3); // Win (2) + NR (1)
    expect(rowF2.points).toBe(1); // Loss (0) + NR (1)
    expect(rowF1.runsScored).toBe(150); // Super Over 99 runs excluded
    expect(rowF1.oversFacedDecimal).toBe(20); // All-out rule used 20.0 overs instead of 18.0
    expect(rowF1.netRunRate).toBe(0); // 150/20 - 150/20 = 0
  });

  it('tracks regular tournament stats separately from Super Over stats', () => {
    const t = makeTournament();
    const bat = makePlayer('bat1', 'Star Batter', 'batter');
    const bowl = makePlayer('bowl1', 'Star Bowler', 'bowler');
    const m: Match = {
      id: 'm1',
      tournamentId: t.id,
      matchNumber: 1,
      stage: 'league',
      roundLabel: 'R1',
      homeFranchiseId: 'f1',
      awayFranchiseId: 'f2',
      venue: 'Guwahati',
      scheduledDate: '2026-05-01',
      scheduledTime: '19:30',
      scheduledAt: '2026-05-01 19:30',
      oversPerInnings: 20,
      powerplayOvers: 6,
      maxOversPerBowler: 4,
      status: 'completed',
      assignedScorerUids: {},
      currentInningsNumber: 2,
      winnerFranchiseId: 'f1',
      resultSummary: 'GUW won',
      isScorecardLocked: true,
      playerOfMatchId: 'bat1',
      createdAt: 1000,
      updatedAt: 1000,
    };

    const regBall: BallEvent = {
      id: 'b1',
      matchId: 'm1',
      tournamentId: t.id,
      inningsId: 'inn1',
      sequenceNumber: 1,
      overNumber: 0,
      ballInOver: 1,
      strikerPlayerId: 'bat1',
      nonStrikerPlayerId: 'bat2',
      bowlerPlayerId: 'bowl1',
      runsBat: 6,
      extraType: null,
      extraRuns: 0,
      totalRuns: 6,
      isLegalDelivery: true,
      isWicket: false,
      recordedByUid: 'sc1',
      timestamp: 100,
    };
    const soBall: BallEvent = {
      ...regBall,
      id: 'b_so',
      inningsId: 'so_inn1',
      isSuperOver: true,
      superOverNumber: 1,
      runsBat: 4,
      totalRuns: 4,
    };

    const stats = computeTournamentPlayerStats({
      tournamentId: t.id,
      players: [bat, bowl],
      matches: [m],
      ballsByMatch: { m1: [regBall, soBall] },
      config: t.config,
    });
    const batStat = stats.find((s) => s.playerId === 'bat1')!;
    expect(batStat.runs).toBe(6);
    expect(batStat.superOver.runs).toBe(4);
    expect(batStat.playerOfMatchAwards).toBe(1);
    expect(batStat.highestScoreDisplay).toBe('6*');
  });

  it('validates JSON backup restoration payloads and escapes CSV output safely', () => {
    const valid = validateBackupPayload({
      schemaVersion: '2.0.0',
      exportedAt: '2026-05-01T00:00:00Z',
      tournamentId: 'tour_1',
      tournament: makeTournament(),
      franchises: { f1: makeFranchise('f1', 'GUW') },
      players: { p1: makePlayer('p1', 'Riyan Das', 'batter') },
    });
    expect(valid.valid).toBe(true);
    expect(valid.counts.franchises).toBe(1);

    const piiLeak = validateBackupPayload({
      schemaVersion: '2.0.0',
      tournamentId: 'tour_1',
      tournament: makeTournament(),
      players: { p1: { ...makePlayer('p1', 'Riyan', 'batter'), phone: '9999999999' } },
    });
    expect(piiLeak.valid).toBe(false);
    expect(piiLeak.errors.some((e) => e.includes('PII'))).toBe(true);

    const csv = toCsv(['Name', 'Note'], [['Guwahati "Giants"', 'Line 1\nLine 2']]);
    expect(csv).toContain('"Guwahati ""Giants"""');
  });

  it('tracks offline drafts, pending sync operations, unique operation IDs, and version conflicts safely', () => {
    const store = new Map<string, string>();
    const dispatched: string[] = [];
    const mockWindow = {
      localStorage: {
        get length() {
          return store.size;
        },
        key(index: number) {
          return Array.from(store.keys())[index] ?? null;
        },
        getItem(k: string) {
          return store.get(k) ?? null;
        },
        setItem(k: string, v: string) {
          store.set(k, v);
        },
        removeItem(k: string) {
          store.delete(k);
        },
      },
      dispatchEvent(evt: { type?: string }) {
        if (evt?.type) dispatched.push(evt.type);
        return true;
      },
    };
    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('CustomEvent', class {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    });

    try {
      const id1 = createOperationId('ball');
      const id2 = createOperationId('ball');
      expect(id1).toMatch(/^ball_\d+_/);
      expect(id1).not.toBe(id2);

      // Version conflict detection
      expect(hasVersionConflict(2000, 1500)).toBe(true);
      expect(hasVersionConflict(1500, 1500)).toBe(false);
      expect(hasVersionConflict(null, 1500)).toBe(false);
      expect(hasVersionConflict(2000, null)).toBe(false);

      // Form draft save/load/clear
      const draft = saveLocalFormDraft('tourney_edit_1', { name: 'PPL 2026' }, 1500, true);
      expect(draft.dirty).toBe(true);
      expect(loadLocalFormDraft<{ name: string }>('tourney_edit_1')?.data.name).toBe('PPL 2026');
      clearLocalFormDraft('tourney_edit_1');
      expect(loadLocalFormDraft('tourney_edit_1')).toBeNull();

      // Pending operation queue & offline ball counter
      upsertPendingOperation({
        operationId: 'op_1',
        entityType: 'tournament_config',
        entityKey: 'tourney_edit_1',
        label: 'PPL ruleset',
        baseUpdatedAt: 1500,
        status: 'conflict',
        createdAt: 100,
        updatedAt: 200,
      });
      expect(listPendingOperations()).toHaveLength(1);
      expect(countPendingSyncItems()).toBe(1);

      const ballDraft: BallEvent = {
        ...createBallEventDraft({
          id: 'b_off_1',
          matchId: 'm1',
          tournamentId: 't1',
          innings: {
            id: 'inn1',
            matchId: 'm1',
            tournamentId: 't1',
            inningsNumber: 1,
            battingFranchiseId: 'f1',
            bowlingFranchiseId: 'f2',
            runs: 0,
            wickets: 0,
            legalBalls: 0,
            maxBalls: 120,
            extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0 },
            strikerId: 'bat1',
            nonStrikerId: 'bat2',
            currentBowlerId: 'bowl1',
            isSuperOver: false,
            isCompleted: false,
            allOut: false,
            updatedAt: 1000,
          },
          sequenceNumber: 1,
          strikerPlayerId: 'bat1',
          nonStrikerPlayerId: 'bat2',
          bowlerPlayerId: 'bowl1',
          runsBat: 4,
          extraType: null,
          isWicket: false,
          recordedByUid: 'sc1',
          config: DEFAULT_TOURNAMENT_CONFIG,
        }),
        clientOpId: id1,
      };
      expect(ballDraft.clientOpId).toBe(id1);

      saveOfflineScoringDraft({
        tournamentId: 't1',
        matchId: 'm1',
        inningsId: 'inn1',
        queuedBalls: [ballDraft],
        updatedAt: 500,
      });
      expect(loadOfflineScoringDraft('t1', 'm1')?.queuedBalls).toHaveLength(1);
      expect(countPendingSyncItems()).toBe(2); // 1 conflict op + 1 queued ball

      removePendingOperation('tourney_edit_1');
      clearOfflineScoringDraft('t1', 'm1');
      expect(countPendingSyncItems()).toBe(0);
      expect(dispatched.length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('maps Firebase Authentication errors into clear user-facing guidance', () => {
    expect(mapFirebaseAuthError({ code: 'auth/invalid-credential' })).toContain('Invalid email or password');
    expect(mapFirebaseAuthError({ code: 'auth/popup-blocked' })).toContain('Redirect Sign-In');
    expect(mapFirebaseAuthError({ code: 'auth/unauthorized-domain' })).toContain('Authorized domains');
    expect(mapFirebaseAuthError({ code: 'auth/account-exists-with-different-credential' })).toContain('link Google/Email');
    expect(mapFirebaseAuthError({ code: 'auth/expired-action-code' })).toContain('expired');
    expect(mapFirebaseAuthError(new Error('Custom auth issue'))).toBe('Custom auth issue');
  });
});
