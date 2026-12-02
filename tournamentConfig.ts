/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  Franchise,
  Match,
  MatchStage,
  TestMatchConfig,
  Tournament,
  TournamentConfig,
  TournamentScheduleFormat,
} from '../types/pitchpro';

export const STANDALONE_TOURNAMENT_ID = '__standalone__';

export const DEFAULT_TEST_MATCH_CONFIG: TestMatchConfig = {
  durationDays: 5,
  inningsPerTeam: 2,
  oversPerDay: 90,
  followOnEnabled: true,
  followOnMarginRuns: 200,
  allowDeclaration: true,
  newBallAfterOvers: 80,
  drawOnTimeExpiry: true,
};

export function normalizeTestMatchConfig(raw?: Partial<TestMatchConfig> | null): TestMatchConfig {
  const safe = raw ?? {};
  const durationDays = Math.max(1, Math.min(5, Math.floor(safe.durationDays ?? 5)));
  const defaultFollowOn = durationDays >= 5 ? 200 : durationDays >= 3 ? 150 : 75;
  return {
    durationDays,
    inningsPerTeam: safe.inningsPerTeam === 1 ? 1 : 2,
    oversPerDay: Math.max(10, Math.floor(safe.oversPerDay ?? 90)),
    followOnEnabled: safe.followOnEnabled ?? true,
    followOnMarginRuns: Math.max(1, Math.floor(safe.followOnMarginRuns ?? defaultFollowOn)),
    allowDeclaration: safe.allowDeclaration ?? true,
    newBallAfterOvers: Math.max(10, Math.floor(safe.newBallAfterOvers ?? 80)),
    drawOnTimeExpiry: safe.drawOnTimeExpiry ?? true,
  };
}

export function getMatchPlayingTeamSize(
  match?: Pick<Match, 'playingTeamSize'> | null,
  config?: Partial<TournamentConfig> | null
): number {
  const raw = match?.playingTeamSize ?? config?.playingXI ?? 11;
  return Math.max(2, Math.min(15, Math.floor(raw)));
}

export const DEFAULT_TOURNAMENT_CONFIG: TournamentConfig = {
  franchiseCount: 8,
  oversPerInnings: 20,
  powerplayOvers: 6,
  maxOversPerBowler: 4,
  playingXI: 11,
  franchisePurseCap: 100000,
  minSquadSize: 11,
  maxSquadSize: 25,
  maxOverseasPlayers: 8,
  baseBidIncrement: 5000,
  bidCountdownSeconds: 30,
  auctionMode: 'open_auction',
  allowPlayerRetention: true,
  maxRetentionsPerFranchise: 2,
  retentionCostMultiplier: 1,
  allowUnsoldReentry: true,
  maxAuctionRounds: 3,
  roleQuotas: {
    batter: 3,
    bowler: 3,
    all_rounder: 2,
    wicket_keeper: 1,
  },
  scheduleFormat: 'single_round_robin',
  playoffQualifiers: 4,
  allowImpactPlayer: false,
  allowSuperOver: true,
  maxSuperOvers: 5,
  extrasConfig: {
    wideRuns: 1,
    noBallRuns: 1,
    penaltyRunsDefault: 5,
    reballWide: true,
    reballNoBall: true,
  },
  nrrAllOutRule: true,
  tieBreakers: ['points', 'wins', 'net_run_rate', 'head_to_head'],
  pointsWin: 2,
  pointsLoss: 0,
  pointsTie: 1,
  pointsNoResult: 1,
  currencyCode: 'CR',
};

export function normalizeTournamentConfig(
  raw?: Partial<TournamentConfig> | null
): TournamentConfig {
  const safe = raw ?? {};
  return {
    ...DEFAULT_TOURNAMENT_CONFIG,
    ...safe,
    testConfig: safe.testConfig ? normalizeTestMatchConfig(safe.testConfig) : null,
    roleQuotas: {
      ...DEFAULT_TOURNAMENT_CONFIG.roleQuotas,
      ...(safe.roleQuotas ?? {}),
    },
    extrasConfig: {
      ...DEFAULT_TOURNAMENT_CONFIG.extrasConfig,
      ...(safe.extrasConfig ?? {}),
    },
    tieBreakers:
      Array.isArray(safe.tieBreakers) && safe.tieBreakers.length > 0
        ? safe.tieBreakers
        : [...DEFAULT_TOURNAMENT_CONFIG.tieBreakers],
  };
}

export function migrateTournamentRecord(raw: Tournament): Tournament {
  return {
    ...raw,
    isPublished: raw.isPublished ?? raw.status !== 'draft',
    config: normalizeTournamentConfig(raw.config),
  };
}

export interface FixtureDraft {
  matchNumber: number;
  stage: MatchStage;
  roundLabel: string;
  homeFranchiseId: string;
  awayFranchiseId: string;
  venue: string;
  scheduledDate: string;
  scheduledTime: string;
  scheduledAt: string;
  oversPerInnings: number;
  powerplayOvers: number;
  maxOversPerBowler: number;
  playingTeamSize: number;
  matchType?: 'tournament' | 'test' | 'friendly' | 'practice';
  testConfig?: TestMatchConfig | null;
}

function buildRoundRobinPairings(teamIds: string[]): Array<Array<[string, string]>> {
  const list = [...teamIds];
  if (list.length % 2 === 1) {
    list.push('__BYE__');
  }
  const n = list.length;
  const rounds: Array<Array<[string, string]>> = [];
  const arr = [...list];

  for (let round = 0; round < n - 1; round += 1) {
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i < n / 2; i += 1) {
      const a = arr[i];
      const b = arr[n - 1 - i];
      if (a !== '__BYE__' && b !== '__BYE__') {
        pairs.push(round % 2 === 0 ? [a, b] : [b, a]);
      }
    }
    rounds.push(pairs);
    const fixed = arr[0];
    const rotated = [fixed, arr[n - 1], ...arr.slice(1, n - 1)];
    for (let i = 0; i < n; i += 1) {
      arr[i] = rotated[i];
    }
  }
  return rounds;
}

export function generateFixturesForTournament(params: {
  tournament: Tournament;
  franchises: Franchise[];
  scheduleFormat?: TournamentScheduleFormat;
  startDate?: string;
  defaultTime?: string;
  defaultVenue?: string;
  existingMatchCount?: number;
}): FixtureDraft[] {
  const { tournament, franchises } = params;
  const activeFranchises = franchises.filter((f) => f.status !== 'inactive');
  if (activeFranchises.length < 2) return [];

  const config = normalizeTournamentConfig(tournament.config);
  const format = params.scheduleFormat ?? config.scheduleFormat;
  const baseDate = params.startDate || new Date().toISOString().slice(0, 10);
  const defaultTime = params.defaultTime || '19:30';
  const venue = params.defaultVenue || tournament.venueCity || 'Main Stadium';
  const teamIds = activeFranchises.map((f) => f.id);
  const drafts: FixtureDraft[] = [];

  const isTest = tournament.format === 'Test' || Boolean(config.testConfig);
  const matchDurationDays = isTest ? (config.testConfig?.durationDays ?? 5) : 1;

  let matchNumber = (params.existingMatchCount ?? 0) + 1;
  let dayOffset = 0;

  const addMatch = (
    homeFranchiseId: string,
    awayFranchiseId: string,
    stage: MatchStage,
    roundLabel: string
  ) => {
    const dt = new Date(`${baseDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + dayOffset);
    const scheduledDate = dt.toISOString().slice(0, 10);
    drafts.push({
      matchNumber,
      stage,
      roundLabel,
      homeFranchiseId,
      awayFranchiseId,
      venue,
      scheduledDate,
      scheduledTime: defaultTime,
      scheduledAt: `${scheduledDate} ${defaultTime}`,
      oversPerInnings: config.oversPerInnings,
      powerplayOvers: config.powerplayOvers,
      maxOversPerBowler: config.maxOversPerBowler,
      playingTeamSize: getMatchPlayingTeamSize(null, config),
      matchType: isTest ? 'test' : 'tournament',
      testConfig: isTest ? normalizeTestMatchConfig(config.testConfig) : null,
    });
    matchNumber += 1;
    dayOffset += matchDurationDays;
  };

  if (format === 'single_round_robin' || format === 'league_playoffs') {
    const rounds = buildRoundRobinPairings(teamIds);
    rounds.forEach((pairs, rIdx) => {
      pairs.forEach(([home, away]) => {
        addMatch(home, away, 'league', `League Round ${rIdx + 1}`);
      });
    });

    if (format === 'league_playoffs') {
      const qCount = Math.min(config.playoffQualifiers, activeFranchises.length);
      if (qCount >= 4) {
        addMatch(teamIds[0], teamIds[1], 'qualifier', 'Qualifier 1 (TBD #1 vs #2)');
        addMatch(teamIds[2], teamIds[3], 'eliminator', 'Eliminator (TBD #3 vs #4)');
        addMatch(teamIds[1], teamIds[2], 'qualifier', 'Qualifier 2 (TBD)');
        addMatch(teamIds[0], teamIds[1], 'final', 'Grand Final (TBD)');
      } else {
        addMatch(teamIds[0], teamIds[1], 'final', 'Grand Final (TBD)');
      }
    }
  } else if (format === 'double_round_robin') {
    const leg1 = buildRoundRobinPairings(teamIds);
    leg1.forEach((pairs, rIdx) => {
      pairs.forEach(([home, away]) => {
        addMatch(home, away, 'league', `Leg 1 · Round ${rIdx + 1}`);
      });
    });
    leg1.forEach((pairs, rIdx) => {
      pairs.forEach(([home, away]) => {
        addMatch(away, home, 'league', `Leg 2 · Round ${rIdx + 1}`);
      });
    });
  } else if (format === 'knockout') {
    const shuffled = [...teamIds];
    const total = shuffled.length;
    if (total === 2) {
      addMatch(shuffled[0], shuffled[1], 'final', 'Grand Final');
    } else if (total <= 4) {
      for (let i = 0; i + 1 < total; i += 2) {
        addMatch(shuffled[i], shuffled[i + 1], 'semi_final', `Semi-Final ${i / 2 + 1}`);
      }
      addMatch(shuffled[0], shuffled[1], 'final', 'Grand Final (TBD)');
    } else {
      for (let i = 0; i + 1 < total; i += 2) {
        addMatch(shuffled[i], shuffled[i + 1], 'qualifier', `Knockout Match ${i / 2 + 1}`);
      }
      addMatch(shuffled[0], shuffled[2] ?? shuffled[1], 'semi_final', 'Semi-Final 1 (TBD)');
      if (total >= 4) {
        addMatch(shuffled[1], shuffled[3] ?? shuffled[0], 'semi_final', 'Semi-Final 2 (TBD)');
      }
      addMatch(shuffled[0], shuffled[1], 'final', 'Grand Final (TBD)');
    }
  } else {
    // Custom starter: one initial pair so admin can customize freely
    addMatch(teamIds[0], teamIds[1], 'custom', 'Custom Match 1');
  }

  return drafts;
}

export function validateScheduleMatchCounts(
  franchises: Franchise[],
  matches: Array<Pick<Match, 'homeFranchiseId' | 'awayFranchiseId' | 'stage'>>,
  format: TournamentScheduleFormat
): {
  valid: boolean;
  expectedLeagueMatchesPerTeam: number | null;
  countsByFranchiseId: Record<string, number>;
  warnings: string[];
} {
  const counts: Record<string, number> = {};
  franchises.forEach((f) => {
    counts[f.id] = 0;
  });

  const leagueMatches = matches.filter((m) => m.stage === 'league');
  const targetMatches =
    format === 'single_round_robin' || format === 'double_round_robin' || format === 'league_playoffs'
      ? leagueMatches
      : matches;

  const warnings: string[] = [];
  targetMatches.forEach((m, idx) => {
    if (m.homeFranchiseId === m.awayFranchiseId) {
      warnings.push(`Fixture #${idx + 1} pairs a franchise against itself.`);
    }
    if (counts[m.homeFranchiseId] !== undefined) counts[m.homeFranchiseId] += 1;
    if (counts[m.awayFranchiseId] !== undefined) counts[m.awayFranchiseId] += 1;
  });

  const n = franchises.length;
  let expected: number | null = null;
  if (format === 'single_round_robin' || format === 'league_playoffs') {
    expected = Math.max(0, n - 1);
  } else if (format === 'double_round_robin') {
    expected = Math.max(0, 2 * (n - 1));
  }

  if (expected !== null && n >= 2) {
    franchises.forEach((f) => {
      if ((counts[f.id] ?? 0) !== expected) {
        warnings.push(
          `${f.shortCode} has ${counts[f.id] ?? 0} league matches (expected ${expected}).`
        );
      }
    });
  }

  return {
    valid: warnings.length === 0,
    expectedLeagueMatchesPerTeam: expected,
    countsByFranchiseId: counts,
    warnings,
  };
}
