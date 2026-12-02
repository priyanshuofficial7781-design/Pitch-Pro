/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  BallEvent,
  BatterScoreLine,
  BowlerScoreLine,
  DismissalType,
  ExtraType,
  FallOfWicketRecord,
  Franchise,
  Innings,
  InningsExtras,
  Match,
  OverallPlayerStats,
  PartnershipRecord,
  Player,
  PlayerTournamentStats,
  PointsTableRow,
  SuperOverRecord,
  Tournament,
  TournamentConfig,
} from '../types/pitchpro';
import {
  getMatchPlayingTeamSize,
  normalizeTestMatchConfig,
  normalizeTournamentConfig,
} from './tournamentConfig';

export const ALL_DISMISSAL_TYPES: DismissalType[] = [
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
  'retired_out',
  'retired_hurt',
  'obstructing_field',
  'hit_ball_twice',
  'timed_out',
];

export function isDismissalAllowedForExtra(
  dismissalType: DismissalType,
  extraType: ExtraType
): boolean {
  if (extraType === 'wide') {
    return (
      dismissalType === 'stumped' ||
      dismissalType === 'run_out' ||
      dismissalType === 'hit_wicket' ||
      dismissalType === 'obstructing_field' ||
      dismissalType === 'retired_out' ||
      dismissalType === 'retired_hurt' ||
      dismissalType === 'timed_out'
    );
  }
  if (extraType === 'no_ball') {
    return (
      dismissalType === 'run_out' ||
      dismissalType === 'obstructing_field' ||
      dismissalType === 'hit_ball_twice' ||
      dismissalType === 'retired_out' ||
      dismissalType === 'retired_hurt' ||
      dismissalType === 'timed_out'
    );
  }
  if (extraType === 'bye' || extraType === 'leg_bye' || extraType === 'penalty') {
    return (
      dismissalType === 'run_out' ||
      dismissalType === 'obstructing_field' ||
      dismissalType === 'retired_out' ||
      dismissalType === 'retired_hurt' ||
      dismissalType === 'timed_out'
    );
  }
  return true;
}

export function doesBowlerGetWicketCredit(dismissalType?: DismissalType | null): boolean {
  return (
    dismissalType === 'bowled' ||
    dismissalType === 'caught' ||
    dismissalType === 'lbw' ||
    dismissalType === 'stumped' ||
    dismissalType === 'hit_wicket'
  );
}

export function doesWicketCountToTeamTotal(dismissalType?: DismissalType | null): boolean {
  return Boolean(dismissalType) && dismissalType !== 'retired_hurt';
}

export function formatOversFromBalls(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function ballsToOversDecimal(legalBalls: number): number {
  return Math.max(0, legalBalls) / 6;
}

export interface ComputedInningsSummary {
  runs: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
  extras: InningsExtras;
  totalExtras: number;
  currentRunRate: number;
  requiredRunRate: number | null;
  batting: Record<string, BatterScoreLine>;
  bowling: Record<string, BowlerScoreLine>;
  partnerships: PartnershipRecord[];
  fallOfWickets: FallOfWicketRecord[];
  overSummaries: Array<{ overNumber: number; runs: number; wickets: number; balls: string[] }>;
  recentBalls: string[];
  suggestedStrikerId: string | null;
  suggestedNonStrikerId: string | null;
  lastCompletedBowlerId: string | null;
  isAllOut: boolean;
  isCompleted: boolean;
}

export function formatBallToken(ball: BallEvent): string {
  const wicketSuffix =
    ball.isWicket && ball.dismissalType !== 'retired_hurt' ? 'W' : '';
  if (ball.extraType === 'wide') {
    return `${ball.totalRuns}Wd${wicketSuffix}`;
  }
  if (ball.extraType === 'no_ball') {
    return `${ball.totalRuns}Nb${wicketSuffix}`;
  }
  if (ball.extraType === 'bye') {
    return `${ball.extraRuns}B${wicketSuffix}`;
  }
  if (ball.extraType === 'leg_bye') {
    return `${ball.extraRuns}Lb${wicketSuffix}`;
  }
  if (ball.extraType === 'penalty') {
    return `${ball.extraRuns}P`;
  }
  if (ball.isWicket && ball.dismissalType !== 'retired_hurt') {
    return ball.runsBat > 0 ? `${ball.runsBat}+W` : 'W';
  }
  if (ball.isWicket && ball.dismissalType === 'retired_hurt') {
    return 'RH';
  }
  return String(ball.runsBat);
}

export function createBallEventDraft(params: {
  id: string;
  matchId: string;
  tournamentId: string;
  innings: Innings;
  sequenceNumber: number;
  strikerPlayerId: string;
  nonStrikerPlayerId: string;
  bowlerPlayerId: string;
  runsBat: number;
  extraType: ExtraType;
  extraRuns?: number;
  isWicket: boolean;
  dismissalType?: DismissalType | null;
  dismissedPlayerId?: string | null;
  fielderPlayerId?: string | null;
  commentary?: string;
  recordedByUid: string;
  config: TournamentConfig;
  playerNames?: Map<string, string>;
}): BallEvent {
  const config = normalizeTournamentConfig(params.config);
  const { innings, extraType } = params;

  if (params.isWicket && params.dismissalType) {
    if (!isDismissalAllowedForExtra(params.dismissalType, extraType)) {
      throw new Error(
        `Dismissal "${params.dismissalType}" is not permitted on a "${extraType}" delivery.`
      );
    }
  }

  let isLegalDelivery = true;
  let normalizedBatRuns = Math.max(0, Math.floor(params.runsBat));
  let normalizedExtraRuns = Math.max(0, Math.floor(params.extraRuns ?? 0));

  if (extraType === 'wide') {
    isLegalDelivery = !config.extrasConfig.reballWide;
    normalizedBatRuns = 0;
    normalizedExtraRuns = Math.max(config.extrasConfig.wideRuns, normalizedExtraRuns || config.extrasConfig.wideRuns);
  } else if (extraType === 'no_ball') {
    isLegalDelivery = !config.extrasConfig.reballNoBall;
    normalizedExtraRuns = Math.max(
      config.extrasConfig.noBallRuns,
      normalizedExtraRuns || config.extrasConfig.noBallRuns
    );
  } else if (extraType === 'bye' || extraType === 'leg_bye') {
    isLegalDelivery = true;
    normalizedBatRuns = 0;
    normalizedExtraRuns = Math.max(1, normalizedExtraRuns);
  } else if (extraType === 'penalty') {
    isLegalDelivery = false;
    normalizedBatRuns = 0;
    normalizedExtraRuns = Math.max(1, normalizedExtraRuns || config.extrasConfig.penaltyRunsDefault);
  }

  const totalRuns = normalizedBatRuns + normalizedExtraRuns;
  const completedBallsBefore = innings.legalBalls;
  const overNumber = Math.floor(completedBallsBefore / 6);
  const ballInOver = isLegalDelivery ? (completedBallsBefore % 6) + 1 : (completedBallsBefore % 6);

  const sName = params.playerNames?.get(params.strikerPlayerId) ?? 'Batter';
  const bName = params.playerNames?.get(params.bowlerPlayerId) ?? 'Bowler';
  const autoCommentary =
    params.commentary?.trim() ||
    `${overNumber}.${ballInOver} ${bName} to ${sName}: ${
      params.isWicket
        ? `OUT (${params.dismissalType ?? 'wicket'})`
        : extraType
          ? `${totalRuns} runs (${extraType.replace('_', ' ')})`
          : totalRuns === 0
            ? 'no run'
            : `${totalRuns} run${totalRuns === 1 ? '' : 's'}`
    }`;

  return {
    id: params.id,
    matchId: params.matchId,
    tournamentId: params.tournamentId,
    inningsId: innings.id,
    isSuperOver: innings.isSuperOver,
    superOverNumber: innings.superOverNumber,
    sequenceNumber: params.sequenceNumber,
    overNumber,
    ballInOver,
    strikerPlayerId: params.strikerPlayerId,
    nonStrikerPlayerId: params.nonStrikerPlayerId,
    bowlerPlayerId: params.bowlerPlayerId,
    runsBat: normalizedBatRuns,
    extraType,
    extraRuns: normalizedExtraRuns,
    totalRuns,
    isLegalDelivery,
    isWicket: params.isWicket,
    dismissalType: params.isWicket ? (params.dismissalType ?? null) : null,
    dismissedPlayerId: params.isWicket
      ? (params.dismissedPlayerId ?? params.strikerPlayerId)
      : null,
    fielderPlayerId: params.isWicket ? (params.fielderPlayerId ?? null) : null,
    commentary: autoCommentary,
    recordedByUid: params.recordedByUid,
    timestamp: Date.now(),
  };
}

export function computeInningsStateFromBalls(
  rawBalls: BallEvent[],
  options: {
    maxBalls: number;
    maxWickets: number;
    isUnlimitedOvers?: boolean;
    targetRuns?: number | null;
    config?: TournamentConfig;
    initialStrikerId?: string | null;
    initialNonStrikerId?: string | null;
    playerNames?: Map<string, string>;
  }
): ComputedInningsSummary {
  const config = normalizeTournamentConfig(options.config);
  const balls = [...rawBalls].sort((a, b) => a.sequenceNumber - b.sequenceNumber);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras: InningsExtras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0 };

  const batting: Record<string, BatterScoreLine> = {};
  const bowling: Record<string, BowlerScoreLine> = {};
  const fallOfWickets: FallOfWicketRecord[] = [];
  const partnerships: PartnershipRecord[] = [];
  const overMap = new Map<
    number,
    { overNumber: number; runs: number; wickets: number; balls: string[]; legalInOver: number }
  >();

  const ensureBatter = (playerId: string): BatterScoreLine => {
    if (!batting[playerId]) {
      batting[playerId] = {
        playerId,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        dismissalText: 'not out',
      };
    }
    return batting[playerId];
  };

  const ensureBowler = (playerId: string): BowlerScoreLine => {
    if (!bowling[playerId]) {
      bowling[playerId] = {
        playerId,
        legalBalls: 0,
        maidens: 0,
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
      };
    }
    return bowling[playerId];
  };

  let strikerId: string | null = options.initialStrikerId ?? null;
  let nonStrikerId: string | null = options.initialNonStrikerId ?? null;
  let lastCompletedBowlerId: string | null = null;

  let activePartnership: PartnershipRecord | null = null;

  const bowlerOverRuns = new Map<string, { bowlerId: string; runsCharged: number; legalCount: number }>();

  for (const ball of balls) {
    if (!strikerId) strikerId = ball.strikerPlayerId;
    if (!nonStrikerId) nonStrikerId = ball.nonStrikerPlayerId;

    const batterLine = ensureBatter(ball.strikerPlayerId);
    ensureBatter(ball.nonStrikerPlayerId);
    const bowlerLine = ensureBowler(ball.bowlerPlayerId);

    if (
      !activePartnership ||
      ((activePartnership.batter1Id !== ball.strikerPlayerId ||
        activePartnership.batter2Id !== ball.nonStrikerPlayerId) &&
        (activePartnership.batter1Id !== ball.nonStrikerPlayerId ||
          activePartnership.batter2Id !== ball.strikerPlayerId))
    ) {
      if (activePartnership) {
        partnerships.push(activePartnership);
      }
      activePartnership = {
        index: partnerships.length + 1,
        batter1Id: ball.strikerPlayerId,
        batter2Id: ball.nonStrikerPlayerId,
        runs: 0,
        balls: 0,
      };
    }

    runs += ball.totalRuns;
    activePartnership.runs += ball.totalRuns;
    if (ball.isLegalDelivery) {
      legalBalls += 1;
      activePartnership.balls += 1;
    }

    // Batter runs & balls faced
    if (ball.extraType !== 'wide' && ball.extraType !== 'penalty') {
      batterLine.balls += 1;
    }
    batterLine.runs += ball.runsBat;
    if (ball.runsBat === 4) batterLine.fours += 1;
    if (ball.runsBat === 6) batterLine.sixes += 1;

    // Extras & Bowler runs conceded (byes & leg-byes NOT charged to bowler)
    let bowlerChargedRuns = ball.runsBat;
    if (ball.extraType === 'wide') {
      extras.wides += ball.extraRuns;
      bowlerLine.wides += ball.extraRuns;
      bowlerChargedRuns += ball.extraRuns;
    } else if (ball.extraType === 'no_ball') {
      extras.noBalls += ball.extraRuns;
      bowlerLine.noBalls += ball.extraRuns;
      bowlerChargedRuns += config.extrasConfig.noBallRuns;
    } else if (ball.extraType === 'bye') {
      extras.byes += ball.extraRuns;
    } else if (ball.extraType === 'leg_bye') {
      extras.legByes += ball.extraRuns;
    } else if (ball.extraType === 'penalty') {
      extras.penalty += ball.extraRuns;
      bowlerChargedRuns = 0;
    }

    if (ball.extraType !== 'penalty') {
      bowlerLine.runsConceded += bowlerChargedRuns;
      if (ball.isLegalDelivery) bowlerLine.legalBalls += 1;
    }

    // Track over summaries & maidens
    const overNum = ball.overNumber;
    const overEntry = overMap.get(overNum) ?? {
      overNumber: overNum,
      runs: 0,
      wickets: 0,
      balls: [],
      legalInOver: 0,
    };
    overEntry.runs += ball.totalRuns;
    overEntry.balls.push(formatBallToken(ball));
    if (ball.isLegalDelivery) overEntry.legalInOver += 1;

    const maidenKey = `${overNum}:${ball.bowlerPlayerId}`;
    const mTrack = bowlerOverRuns.get(maidenKey) ?? {
      bowlerId: ball.bowlerPlayerId,
      runsCharged: 0,
      legalCount: 0,
    };
    mTrack.runsCharged += bowlerChargedRuns;
    if (ball.isLegalDelivery) mTrack.legalCount += 1;
    bowlerOverRuns.set(maidenKey, mTrack);

    // Wickets
    if (ball.isWicket && ball.dismissalType) {
      const dismissedId = ball.dismissedPlayerId ?? ball.strikerPlayerId;
      const dismissedLine = ensureBatter(dismissedId);
      const bowlerName = options.playerNames?.get(ball.bowlerPlayerId) ?? 'Bowler';
      const fielderName = ball.fielderPlayerId
        ? options.playerNames?.get(ball.fielderPlayerId) ?? 'Fielder'
        : 'Fielder';

      if (ball.dismissalType === 'retired_hurt') {
        dismissedLine.isOut = false;
        dismissedLine.dismissalType = 'retired_hurt';
        dismissedLine.dismissalText = 'retired hurt';
      } else {
        wickets += 1;
        overEntry.wickets += 1;
        dismissedLine.isOut = true;
        dismissedLine.dismissalType = ball.dismissalType;
        dismissedLine.bowlerPlayerId = ball.bowlerPlayerId;
        dismissedLine.fielderPlayerId = ball.fielderPlayerId ?? null;

        let text = ball.dismissalType.replace('_', ' ');
        if (ball.dismissalType === 'bowled') text = `b ${bowlerName}`;
        else if (ball.dismissalType === 'caught') text = `c ${fielderName} b ${bowlerName}`;
        else if (ball.dismissalType === 'lbw') text = `lbw b ${bowlerName}`;
        else if (ball.dismissalType === 'stumped') text = `st ${fielderName} b ${bowlerName}`;
        else if (ball.dismissalType === 'hit_wicket') text = `hit wicket b ${bowlerName}`;
        else if (ball.dismissalType === 'run_out') text = `run out (${fielderName})`;
        dismissedLine.dismissalText = text;

        if (doesBowlerGetWicketCredit(ball.dismissalType)) {
          bowlerLine.wickets += 1;
        }

        fallOfWickets.push({
          wicketNumber: wickets,
          scoreRuns: runs,
          oversDisplay: formatOversFromBalls(legalBalls),
          dismissedPlayerId: dismissedId,
          dismissalText: text,
        });
        activePartnership.wicketNumber = wickets;
      }
    }

    overMap.set(overNum, overEntry);

    // Strike rotation calculation
    let runsForCross = ball.runsBat;
    if (ball.extraType === 'wide') {
      runsForCross = Math.max(0, ball.extraRuns - config.extrasConfig.wideRuns);
    } else if (ball.extraType === 'no_ball') {
      runsForCross = ball.runsBat + Math.max(0, ball.extraRuns - config.extrasConfig.noBallRuns);
    } else if (ball.extraType === 'bye' || ball.extraType === 'leg_bye') {
      runsForCross = ball.extraRuns;
    }

    let nextStriker = ball.strikerPlayerId;
    let nextNonStriker = ball.nonStrikerPlayerId;

    if (runsForCross % 2 === 1) {
      nextStriker = ball.nonStrikerPlayerId;
      nextNonStriker = ball.strikerPlayerId;
    }

    if (ball.isWicket && ball.dismissalType) {
      const dismissedId = ball.dismissedPlayerId ?? ball.strikerPlayerId;
      if (nextStriker === dismissedId) nextStriker = '';
      if (nextNonStriker === dismissedId) nextNonStriker = '';
    }

    if (ball.isLegalDelivery && legalBalls % 6 === 0) {
      const tmp = nextStriker;
      nextStriker = nextNonStriker;
      nextNonStriker = tmp;
      lastCompletedBowlerId = ball.bowlerPlayerId;
    }

    strikerId = nextStriker || null;
    nonStrikerId = nextNonStriker || null;
  }

  if (activePartnership) {
    partnerships.push(activePartnership);
  }

  for (const track of bowlerOverRuns.values()) {
    if (track.legalCount === 6 && track.runsCharged === 0 && bowling[track.bowlerId]) {
      bowling[track.bowlerId].maidens += 1;
    }
  }

  const totalExtras =
    extras.wides + extras.noBalls + extras.byes + extras.legByes + extras.penalty;
  const oversDec = legalBalls / 6;
  const currentRunRate = oversDec > 0 ? Number((runs / oversDec).toFixed(2)) : 0;

  let requiredRunRate: number | null = null;
  if (typeof options.targetRuns === 'number' && options.targetRuns > 0) {
    const runsNeeded = Math.max(0, options.targetRuns - runs);
    const ballsRemaining = Math.max(0, options.maxBalls - legalBalls);
    if (runsNeeded === 0) requiredRunRate = 0;
    else if (ballsRemaining > 0) {
      requiredRunRate = Number(((runsNeeded * 6) / ballsRemaining).toFixed(2));
    }
  }

  const isAllOut = wickets >= options.maxWickets;
  const targetReached =
    typeof options.targetRuns === 'number' && options.targetRuns > 0 && runs >= options.targetRuns;
  const isCompleted =
    isAllOut || (!options.isUnlimitedOvers && legalBalls >= options.maxBalls) || targetReached;

  return {
    runs,
    wickets,
    legalBalls,
    oversDisplay: formatOversFromBalls(legalBalls),
    extras,
    totalExtras,
    currentRunRate,
    requiredRunRate,
    batting,
    bowling,
    partnerships,
    fallOfWickets,
    overSummaries: Array.from(overMap.values()).sort((a, b) => a.overNumber - b.overNumber),
    recentBalls: balls.slice(-12).map(formatBallToken),
    suggestedStrikerId: strikerId,
    suggestedNonStrikerId: nonStrikerId,
    lastCompletedBowlerId,
    isAllOut,
    isCompleted,
  };
}

export function evaluateRegulationMatchResult(params: {
  innings1: Innings | null;
  innings2: Innings | null;
  match: Match;
  franchisesById: Map<string, Franchise>;
  config: TournamentConfig;
  teamShortCodesById?: Map<string, string>;
}): {
  status: Match['status'];
  winnerFranchiseId: string | null;
  resultSummary: string;
  requiresSuperOver: boolean;
} {
  const { innings1, innings2, match, franchisesById, teamShortCodesById } = params;
  const config = normalizeTournamentConfig(params.config);

  if (!innings1 || !innings2) {
    return {
      status: match.status,
      winnerFranchiseId: null,
      resultSummary: 'Innings in progress',
      requiresSuperOver: false,
    };
  }

  const resolveCode = (id: string) =>
    teamShortCodesById?.get(id) ??
    franchisesById.get(id)?.shortCode ??
    (id === match.homeFranchiseId ? match.homeTeamShortCode || match.homeTeamName : undefined) ??
    (id === match.awayFranchiseId ? match.awayTeamShortCode || match.awayTeamName : undefined) ??
    id;

  const team1Name = resolveCode(innings1.battingFranchiseId);
  const team2Name = resolveCode(innings2.battingFranchiseId);

  const target = innings2.targetRuns ?? innings1.runs + 1;
  const parToTie = target - 1;
  const teamSize = getMatchPlayingTeamSize(match, config);

  if (innings2.runs >= target) {
    const maxWickets = Math.max(1, teamSize - 1);
    const wicketsRemaining = Math.max(1, maxWickets - innings2.wickets);
    return {
      status: 'completed',
      winnerFranchiseId: innings2.battingFranchiseId,
      resultSummary: `${team2Name} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`,
      requiresSuperOver: false,
    };
  }

  if (innings2.isCompleted) {
    if (innings2.runs === parToTie) {
      if (config.allowSuperOver && (match.matchType ?? 'tournament') === 'tournament') {
        return {
          status: 'super_over',
          winnerFranchiseId: null,
          resultSummary: `Match tied (${team1Name} & ${team2Name} level on ${parToTie}) — Super Over required`,
          requiresSuperOver: true,
        };
      }
      return {
        status: 'completed',
        winnerFranchiseId: null,
        resultSummary: `Match tied (${parToTie} runs each)`,
        requiresSuperOver: false,
      };
    }

    const margin = parToTie - innings2.runs;
    return {
      status: 'completed',
      winnerFranchiseId: innings1.battingFranchiseId,
      resultSummary: `${team1Name} won by ${margin} run${margin === 1 ? '' : 's'}`,
      requiresSuperOver: false,
    };
  }

  return {
    status: 'live',
    winnerFranchiseId: null,
    resultSummary: `${team2Name} need ${target - innings2.runs} runs`,
    requiresSuperOver: false,
  };
}

export interface TestMatchEvaluation {
  status: Match['status'];
  winnerFranchiseId: string | null;
  outcomeType: 'win_innings' | 'win_runs' | 'win_wickets' | 'draw' | 'tie' | null;
  resultSummary: string;
  leadSummary: string;
  followOnAvailable: boolean;
  followOnMargin: number;
  teamTotals: Record<string, number>;
  nextInningsNumber: 1 | 2 | 3 | 4 | null;
  nextBattingTeamId: string | null;
  nextBowlingTeamId: string | null;
  fourthInningsTarget: number | null;
}

export function evaluateTestMatchOutcome(params: {
  match: Match;
  innings: Innings[];
  teamShortCodesById?: Map<string, string>;
  config?: TournamentConfig;
  forceDraw?: boolean;
}): TestMatchEvaluation {
  const { match, teamShortCodesById, forceDraw } = params;
  const testConfig = normalizeTestMatchConfig(match.testConfig);
  const regInnings = [...params.innings]
    .filter((i) => !i.isSuperOver)
    .sort((a, b) => a.inningsNumber - b.inningsNumber);

  const homeId = match.homeFranchiseId;
  const awayId = match.awayFranchiseId;
  const code = (id: string) =>
    teamShortCodesById?.get(id) ??
    (id === homeId
      ? match.homeTeamShortCode || match.homeTeamName || id
      : match.awayTeamShortCode || match.awayTeamName || id);

  const teamTotals: Record<string, number> = {
    [homeId]: 0,
    [awayId]: 0,
  };
  for (const inn of regInnings) {
    teamTotals[inn.battingFranchiseId] = (teamTotals[inn.battingFranchiseId] ?? 0) + inn.runs;
  }

  const inn1 = regInnings.find((i) => i.inningsNumber === 1) ?? null;
  const inn2 = regInnings.find((i) => i.inningsNumber === 2) ?? null;
  const inn3 = regInnings.find((i) => i.inningsNumber === 3) ?? null;
  const inn4 = regInnings.find((i) => i.inningsNumber === 4) ?? null;

  const teamSize = getMatchPlayingTeamSize(match, params.config);
  const maxWickets = Math.max(1, teamSize - 1);

  if (forceDraw) {
    return {
      status: 'completed',
      winnerFranchiseId: null,
      outcomeType: 'draw',
      resultSummary: `Match drawn (${code(homeId)} ${teamTotals[homeId]} vs ${code(awayId)} ${teamTotals[awayId]} aggregate)`,
      leadSummary: 'Match ended in a draw',
      followOnAvailable: false,
      followOnMargin: 0,
      teamTotals,
      nextInningsNumber: null,
      nextBattingTeamId: null,
      nextBowlingTeamId: null,
      fourthInningsTarget: null,
    };
  }

  // Single-innings Test format (2 innings total)
  if (testConfig.inningsPerTeam === 1) {
    if (inn1 && inn1.isCompleted && inn2) {
      const target = inn1.runs + 1;
      if (inn2.runs >= target) {
        const wktsLeft = Math.max(1, maxWickets - inn2.wickets);
        return {
          status: 'completed',
          winnerFranchiseId: inn2.battingFranchiseId,
          outcomeType: 'win_wickets',
          resultSummary: `${code(inn2.battingFranchiseId)} won by ${wktsLeft} wicket${wktsLeft === 1 ? '' : 's'}`,
          leadSummary: `${code(inn2.battingFranchiseId)} chased ${target}`,
          followOnAvailable: false,
          followOnMargin: 0,
          teamTotals,
          nextInningsNumber: null,
          nextBattingTeamId: null,
          nextBowlingTeamId: null,
          fourthInningsTarget: target,
        };
      }
      if (inn2.isCompleted) {
        if (inn2.runs === inn1.runs) {
          return {
            status: 'completed',
            winnerFranchiseId: null,
            outcomeType: 'tie',
            resultSummary: `Test match tied (${inn1.runs} runs each)`,
            leadSummary: `Scores level on ${inn1.runs}`,
            followOnAvailable: false,
            followOnMargin: 0,
            teamTotals,
            nextInningsNumber: null,
            nextBattingTeamId: null,
            nextBowlingTeamId: null,
            fourthInningsTarget: target,
          };
        }
        const margin = inn1.runs - inn2.runs;
        return {
          status: 'completed',
          winnerFranchiseId: inn1.battingFranchiseId,
          outcomeType: 'win_runs',
          resultSummary: `${code(inn1.battingFranchiseId)} won by ${margin} run${margin === 1 ? '' : 's'}`,
          leadSummary: `${code(inn1.battingFranchiseId)} won by ${margin} runs`,
          followOnAvailable: false,
          followOnMargin: 0,
          teamTotals,
          nextInningsNumber: null,
          nextBattingTeamId: null,
          nextBowlingTeamId: null,
          fourthInningsTarget: target,
        };
      }
      return {
        status: match.status === 'paused' ? 'paused' : 'live',
        winnerFranchiseId: null,
        outcomeType: null,
        resultSummary: `${code(inn2.battingFranchiseId)} need ${target - inn2.runs} runs`,
        leadSummary:
          inn2.runs >= inn1.runs
            ? `${code(inn2.battingFranchiseId)} lead by ${inn2.runs - inn1.runs} runs`
            : `${code(inn2.battingFranchiseId)} trail by ${inn1.runs - inn2.runs} runs`,
        followOnAvailable: false,
        followOnMargin: 0,
        teamTotals,
        nextInningsNumber: null,
        nextBattingTeamId: null,
        nextBowlingTeamId: null,
        fourthInningsTarget: target,
      };
    }

    const nextInnNum = inn1?.isCompleted && !inn2 ? 2 : null;
    return {
      status: inn1?.isCompleted && !inn2 ? 'innings_break' : match.status,
      winnerFranchiseId: null,
      outcomeType: null,
      resultSummary: inn1
        ? `${code(inn1.battingFranchiseId)} ${inn1.runs}/${inn1.wickets}${inn1.declared ? ' dec' : ''}`
        : 'Test match ready',
      leadSummary: inn1 ? `1st Innings: ${code(inn1.battingFranchiseId)} ${inn1.runs}/${inn1.wickets}` : 'Awaiting 1st innings',
      followOnAvailable: false,
      followOnMargin: 0,
      teamTotals,
      nextInningsNumber: nextInnNum,
      nextBattingTeamId: nextInnNum === 2 && inn1 ? inn1.bowlingFranchiseId : null,
      nextBowlingTeamId: nextInnNum === 2 && inn1 ? inn1.battingFranchiseId : null,
      fourthInningsTarget: inn1?.isCompleted ? inn1.runs + 1 : null,
    };
  }

  // Standard 2-innings-per-team (4-innings Test Match)
  if (inn1 && inn2 && inn2.isCompleted) {
    const teamA = inn1.battingFranchiseId;
    const teamB = inn2.battingFranchiseId;
    const leadAfterTwo = inn1.runs - inn2.runs;
    const followOnAvailable =
      testConfig.followOnEnabled && leadAfterTwo >= testConfig.followOnMarginRuns && !inn3;
    const followOnEnforced = Boolean(match.testState?.followOnEnforced || inn3?.followOnInnings);

    // Check 3rd innings completion & potential innings victory or 4th innings target
    if (inn3 && inn3.isCompleted) {
      const teamBatting3 = inn3.battingFranchiseId;
      const teamBowling3 = inn3.bowlingFranchiseId;
      const totalBatting3 = teamTotals[teamBatting3] ?? 0;
      const totalBowling3 = teamTotals[teamBowling3] ?? 0;

      // Case A: Team B batted 2nd & followed on (batted 3rd) and STILL trails Team A's 1st innings total -> Team A wins by an innings!
      if (followOnEnforced && teamBatting3 === teamB && totalBatting3 < totalBowling3) {
        const margin = totalBowling3 - totalBatting3;
        return {
          status: 'completed',
          winnerFranchiseId: teamA,
          outcomeType: 'win_innings',
          resultSummary: `${code(teamA)} won by an innings and ${margin} run${margin === 1 ? '' : 's'}`,
          leadSummary: `${code(teamA)} won by an innings & ${margin} runs`,
          followOnAvailable: false,
          followOnMargin: 0,
          teamTotals,
          nextInningsNumber: null,
          nextBattingTeamId: null,
          nextBowlingTeamId: null,
          fourthInningsTarget: null,
        };
      }

      // Exact aggregate tie after 3 innings with 0 target needed? No — in Test cricket if teamB trails by 0 after following on, teamA needs 1 run to win (4th innings).
      const targetFor4 = totalBatting3 - totalBowling3 + 1;

      if (!inn4) {
        // Normal (no follow-on): Team A batted 3rd; Team B bats 4th. If Team A still trailed after 3 innings (rare if declared behind, only possible if Team A trailed even after inn3!)
        if (!followOnEnforced && totalBatting3 < totalBowling3) {
          const margin = totalBowling3 - totalBatting3;
          return {
            status: 'completed',
            winnerFranchiseId: teamB,
            outcomeType: 'win_innings',
            resultSummary: `${code(teamB)} won by an innings and ${margin} run${margin === 1 ? '' : 's'}`,
            leadSummary: `${code(teamB)} won by an innings & ${margin} runs`,
            followOnAvailable: false,
            followOnMargin: 0,
            teamTotals,
            nextInningsNumber: null,
            nextBattingTeamId: null,
            nextBowlingTeamId: null,
            fourthInningsTarget: null,
          };
        }

        return {
          status: match.status === 'paused' ? 'paused' : 'innings_break',
          winnerFranchiseId: null,
          outcomeType: null,
          resultSummary: `${code(teamBowling3)} need ${Math.max(1, targetFor4)} runs to win`,
          leadSummary: `${code(teamBatting3)} lead by ${Math.max(0, totalBatting3 - totalBowling3)} runs`,
          followOnAvailable: false,
          followOnMargin: 0,
          teamTotals,
          nextInningsNumber: 4,
          nextBattingTeamId: teamBowling3,
          nextBowlingTeamId: teamBatting3,
          fourthInningsTarget: Math.max(1, targetFor4),
        };
      }

      // 4th innings exists
      const batting4 = inn4.battingFranchiseId;
      const bowling4 = inn4.bowlingFranchiseId;
      const chaseTarget = inn4.targetRuns ?? Math.max(1, (teamTotals[bowling4] ?? 0) - ((teamTotals[batting4] ?? 0) - inn4.runs) + 1);

      if (inn4.runs >= chaseTarget) {
        const wktsLeft = Math.max(1, maxWickets - inn4.wickets);
        return {
          status: 'completed',
          winnerFranchiseId: batting4,
          outcomeType: 'win_wickets',
          resultSummary: `${code(batting4)} won by ${wktsLeft} wicket${wktsLeft === 1 ? '' : 's'}`,
          leadSummary: `${code(batting4)} chased ${chaseTarget}`,
          followOnAvailable: false,
          followOnMargin: 0,
          teamTotals,
          nextInningsNumber: null,
          nextBattingTeamId: null,
          nextBowlingTeamId: null,
          fourthInningsTarget: chaseTarget,
        };
      }

      if (inn4.isCompleted) {
        const diff = (teamTotals[bowling4] ?? 0) - (teamTotals[batting4] ?? 0);
        if (diff === 0) {
          return {
            status: 'completed',
            winnerFranchiseId: null,
            outcomeType: 'tie',
            resultSummary: `Test match tied (${teamTotals[bowling4]} aggregate runs each)`,
            leadSummary: `Aggregate tied on ${teamTotals[bowling4]}`,
            followOnAvailable: false,
            followOnMargin: 0,
            teamTotals,
            nextInningsNumber: null,
            nextBattingTeamId: null,
            nextBowlingTeamId: null,
            fourthInningsTarget: chaseTarget,
          };
        }
        return {
          status: 'completed',
          winnerFranchiseId: bowling4,
          outcomeType: 'win_runs',
          resultSummary: `${code(bowling4)} won by ${diff} run${diff === 1 ? '' : 's'}`,
          leadSummary: `${code(bowling4)} won by ${diff} runs`,
          followOnAvailable: false,
          followOnMargin: 0,
          teamTotals,
          nextInningsNumber: null,
          nextBattingTeamId: null,
          nextBowlingTeamId: null,
          fourthInningsTarget: chaseTarget,
        };
      }

      return {
        status: match.status === 'paused' ? 'paused' : 'live',
        winnerFranchiseId: null,
        outcomeType: null,
        resultSummary: `${code(batting4)} need ${chaseTarget - inn4.runs} runs to win`,
        leadSummary: `${code(batting4)} ${inn4.runs}/${inn4.wickets} · Target ${chaseTarget}`,
        followOnAvailable: false,
        followOnMargin: 0,
        teamTotals,
        nextInningsNumber: null,
        nextBattingTeamId: null,
        nextBowlingTeamId: null,
        fourthInningsTarget: chaseTarget,
      };
    }

    // Innings 3 in progress
    if (inn3 && !inn3.isCompleted) {
      const batting3 = inn3.battingFranchiseId;
      const bowling3 = inn3.bowlingFranchiseId;
      const diff = (teamTotals[batting3] ?? 0) - (teamTotals[bowling3] ?? 0);
      const leadSummary =
        diff >= 0
          ? `${code(batting3)} lead by ${diff} run${diff === 1 ? '' : 's'}`
          : `${code(batting3)} trail by ${Math.abs(diff)} run${Math.abs(diff) === 1 ? '' : 's'}`;
      return {
        status: match.status === 'paused' ? 'paused' : 'live',
        winnerFranchiseId: null,
        outcomeType: null,
        resultSummary: leadSummary,
        leadSummary,
        followOnAvailable: false,
        followOnMargin: 0,
        teamTotals,
        nextInningsNumber: null,
        nextBattingTeamId: null,
        nextBowlingTeamId: null,
        fourthInningsTarget: null,
      };
    }

    // Between Innings 2 and Innings 3
    const nextBat = followOnEnforced ? teamB : teamA;
    const nextBowl = followOnEnforced ? teamA : teamB;
    const leadSummary =
      leadAfterTwo >= 0
        ? `${code(teamA)} lead by ${leadAfterTwo} run${leadAfterTwo === 1 ? '' : 's'}`
        : `${code(teamB)} lead by ${Math.abs(leadAfterTwo)} run${Math.abs(leadAfterTwo) === 1 ? '' : 's'}`;

    return {
      status: match.status === 'paused' ? 'paused' : 'innings_break',
      winnerFranchiseId: null,
      outcomeType: null,
      resultSummary: followOnAvailable
        ? `${leadSummary} · Follow-on available`
        : leadSummary,
      leadSummary,
      followOnAvailable,
      followOnMargin: Math.max(0, leadAfterTwo),
      teamTotals,
      nextInningsNumber: 3,
      nextBattingTeamId: nextBat,
      nextBowlingTeamId: nextBowl,
      fourthInningsTarget: null,
    };
  }

  // Innings 1 or 2 in progress / break
  if (inn1 && inn1.isCompleted && !inn2) {
    return {
      status: match.status === 'paused' ? 'paused' : 'innings_break',
      winnerFranchiseId: null,
      outcomeType: null,
      resultSummary: `${code(inn1.battingFranchiseId)} ${inn1.runs}/${inn1.wickets}${inn1.declared ? ' dec' : ''}`,
      leadSummary: `${code(inn1.bowlingFranchiseId)} trail by ${inn1.runs} runs`,
      followOnAvailable: false,
      followOnMargin: 0,
      teamTotals,
      nextInningsNumber: 2,
      nextBattingTeamId: inn1.bowlingFranchiseId,
      nextBowlingTeamId: inn1.battingFranchiseId,
      fourthInningsTarget: null,
    };
  }

  if (inn2 && !inn2.isCompleted && inn1) {
    const diff = inn2.runs - inn1.runs;
    const leadSummary =
      diff >= 0
        ? `${code(inn2.battingFranchiseId)} lead by ${diff} run${diff === 1 ? '' : 's'}`
        : `${code(inn2.battingFranchiseId)} trail by ${Math.abs(diff)} run${Math.abs(diff) === 1 ? '' : 's'}`;
    return {
      status: match.status === 'paused' ? 'paused' : 'live',
      winnerFranchiseId: null,
      outcomeType: null,
      resultSummary: leadSummary,
      leadSummary,
      followOnAvailable: false,
      followOnMargin: 0,
      teamTotals,
      nextInningsNumber: null,
      nextBattingTeamId: null,
      nextBowlingTeamId: null,
      fourthInningsTarget: null,
    };
  }

  return {
    status: match.status,
    winnerFranchiseId: null,
    outcomeType: null,
    resultSummary: inn1
      ? `${code(inn1.battingFranchiseId)} ${inn1.runs}/${inn1.wickets}`
      : 'Test match scheduled',
    leadSummary: inn1 ? `1st Innings: ${code(inn1.battingFranchiseId)} ${inn1.runs}/${inn1.wickets}` : 'Awaiting toss',
    followOnAvailable: false,
    followOnMargin: 0,
    teamTotals,
    nextInningsNumber: null,
    nextBattingTeamId: null,
    nextBowlingTeamId: null,
    fourthInningsTarget: null,
  };
}

export function evaluateSuperOverOutcome(
  superOver: SuperOverRecord,
  franchisesById: Map<string, Franchise>,
  completedSecondInnings: boolean
): {
  status: SuperOverRecord['status'];
  winnerFranchiseId: string | null;
  summary: string;
} {
  const t1 = franchisesById.get(superOver.firstBattingFranchiseId)?.shortCode ?? superOver.firstBattingFranchiseId;
  const t2 = franchisesById.get(superOver.secondBattingFranchiseId)?.shortCode ?? superOver.secondBattingFranchiseId;

  if (superOver.innings2Runs > superOver.innings1Runs) {
    return {
      status: 'completed',
      winnerFranchiseId: superOver.secondBattingFranchiseId,
      summary: `${t2} won Super Over #${superOver.superOverNumber} (${superOver.innings2Runs}/${superOver.innings2Wickets} vs ${superOver.innings1Runs}/${superOver.innings1Wickets})`,
    };
  }
  if (!completedSecondInnings) {
    return {
      status: 'active',
      winnerFranchiseId: null,
      summary: `Super Over #${superOver.superOverNumber} in progress`,
    };
  }
  if (superOver.innings2Runs === superOver.innings1Runs) {
    return {
      status: 'tied',
      winnerFranchiseId: null,
      summary: `Super Over #${superOver.superOverNumber} tied (${superOver.innings1Runs} each) — Another Super Over required`,
    };
  }
  return {
    status: 'completed',
    winnerFranchiseId: superOver.firstBattingFranchiseId,
    summary: `${t1} won Super Over #${superOver.superOverNumber} by ${superOver.innings1Runs - superOver.innings2Runs} run(s)`,
  };
}

export function computePointsTableAndNRR(params: {
  tournament: Tournament;
  franchises: Franchise[];
  matches: Match[];
  inningsByMatch: Record<string, Innings[]>;
  existingRows?: PointsTableRow[];
}): PointsTableRow[] {
  const config = normalizeTournamentConfig(params.tournament.config);
  const existingById = new Map((params.existingRows ?? []).map((r) => [r.franchiseId, r]));

  const rowsById = new Map<string, PointsTableRow>();
  for (const f of params.franchises) {
    const existing = existingById.get(f.id);
    rowsById.set(f.id, {
      franchiseId: f.id,
      tournamentId: params.tournament.id,
      played: 0,
      won: 0,
      lost: 0,
      tied: 0,
      draws: 0,
      noResult: 0,
      points: 0,
      runsScored: 0,
      oversFacedDecimal: 0,
      runsConceded: 0,
      oversBowledDecimal: 0,
      netRunRate: 0,
      manualCorrectionNote: existing?.manualCorrectionNote ?? null,
      correctedByUid: existing?.correctedByUid ?? null,
      updatedAt: Date.now(),
    });
  }

  const isTestTournament =
    params.tournament.format === 'Test' || Boolean(config.testConfig);
  const pointsWin = isTestTournament && config.pointsWin === 2 ? 12 : config.pointsWin;
  const pointsTie = isTestTournament && config.pointsTie === 1 ? 6 : config.pointsTie;
  const pointsDraw = isTestTournament ? 4 : config.pointsTie;
  const pointsLoss = config.pointsLoss ?? 0;
  const pointsNoResult = config.pointsNoResult;

  // Only tournament/test matches (never standalone friendly/practice) count for tournament standings & NRR
  const relevantMatches = params.matches.filter(
    (m) =>
      (!m.matchType || m.matchType === 'tournament' || (isTestTournament && m.matchType === 'test')) &&
      !m.isStandalone &&
      (m.status === 'completed' || m.status === 'abandoned') &&
      (config.scheduleFormat === 'league_playoffs' ? m.stage === 'league' : true)
  );

  for (const match of relevantMatches) {
    const homeRow = rowsById.get(match.homeFranchiseId);
    const awayRow = rowsById.get(match.awayFranchiseId);
    if (!homeRow || !awayRow) continue;

    homeRow.played += 1;
    awayRow.played += 1;

    if (match.status === 'abandoned') {
      homeRow.noResult += 1;
      awayRow.noResult += 1;
      homeRow.points += pointsNoResult;
      awayRow.points += pointsNoResult;
      // Abandoned / No-result matches are strictly excluded from NRR calculations
      continue;
    }

    const summaryLower = (match.resultSummary ?? '').toLowerCase();
    const isDraw =
      summaryLower.includes('drawn') ||
      summaryLower.includes('draw') ||
      (isTestTournament && !match.winnerFranchiseId && !summaryLower.includes('tie'));

    if (isDraw) {
      homeRow.draws = (homeRow.draws ?? 0) + 1;
      awayRow.draws = (awayRow.draws ?? 0) + 1;
      homeRow.points += pointsDraw;
      awayRow.points += pointsDraw;
    } else if (match.winnerFranchiseId === match.homeFranchiseId) {
      homeRow.won += 1;
      awayRow.lost += 1;
      homeRow.points += pointsWin;
      awayRow.points += pointsLoss;
    } else if (match.winnerFranchiseId === match.awayFranchiseId) {
      awayRow.won += 1;
      homeRow.lost += 1;
      awayRow.points += pointsWin;
      homeRow.points += pointsLoss;
    } else {
      homeRow.tied += 1;
      awayRow.tied += 1;
      homeRow.points += pointsTie;
      awayRow.points += pointsTie;
    }

    // Exclude Super Over innings strictly from regulation NRR!
    const regInnings = (params.inningsByMatch[match.id] ?? []).filter((inn) => !inn.isSuperOver);
    if (regInnings.length === 0) continue;

    if (match.rainRevision && match.rainRevision.revisedTarget > 0) {
      const inn1 = regInnings.find((inn) => inn.inningsNumber === 1);
      const inn2 = regInnings.find((inn) => inn.inningsNumber === 2);
      if (inn1 && inn2) {
        const inn1Row = rowsById.get(inn1.battingFranchiseId);
        const inn2Row = rowsById.get(inn2.battingFranchiseId);
        if (inn1Row && inn2Row) {
          const inn1Runs = match.rainRevision.revisedTarget - 1;
          const inn1BallsEffective =
            match.rainRevision.revisedOvers > 0
              ? match.rainRevision.revisedOvers * 6
              : config.nrrAllOutRule && inn1.allOut
                ? inn1.maxBalls
                : inn1.legalBalls;

          const inn2Runs = inn2.runs;
          const inn2BallsEffective =
            config.nrrAllOutRule && inn2.allOut ? inn2.maxBalls : inn2.legalBalls;

          const inn1Overs = ballsToOversDecimal(inn1BallsEffective);
          const inn2Overs = ballsToOversDecimal(inn2BallsEffective);

          inn1Row.runsScored += inn1Runs;
          inn1Row.oversFacedDecimal += inn1Overs;
          inn1Row.runsConceded += inn2Runs;
          inn1Row.oversBowledDecimal += inn2Overs;

          inn2Row.runsScored += inn2Runs;
          inn2Row.oversFacedDecimal += inn2Overs;
          inn2Row.runsConceded += inn1Runs;
          inn2Row.oversBowledDecimal += inn1Overs;
        }
      }
    } else {
      // Standard limited-overs or multi-innings Test matches: accumulate for all regulation innings
      for (const inn of regInnings) {
        const batRow = rowsById.get(inn.battingFranchiseId);
        const bowlRow = rowsById.get(inn.bowlingFranchiseId);
        const ballsEffective =
          config.nrrAllOutRule && inn.allOut ? inn.maxBalls : inn.legalBalls;
        const overs = ballsToOversDecimal(ballsEffective);
        if (batRow) {
          batRow.runsScored += inn.runs;
          batRow.oversFacedDecimal += overs;
        }
        if (bowlRow) {
          bowlRow.runsConceded += inn.runs;
          bowlRow.oversBowledDecimal += overs;
        }
      }
    }
  }

  const headToHeadWinner = (aId: string, bId: string): number => {
    let aWins = 0;
    let bWins = 0;
    for (const m of relevantMatches) {
      const involvesBoth =
        (m.homeFranchiseId === aId && m.awayFranchiseId === bId) ||
        (m.homeFranchiseId === bId && m.awayFranchiseId === aId);
      if (!involvesBoth) continue;
      if (m.winnerFranchiseId === aId) aWins += 1;
      if (m.winnerFranchiseId === bId) bWins += 1;
    }
    return bWins - aWins;
  };

  const rows = Array.from(rowsById.values()).map((row) => {
    const forRate = row.oversFacedDecimal > 0 ? row.runsScored / row.oversFacedDecimal : 0;
    const againstRate = row.oversBowledDecimal > 0 ? row.runsConceded / row.oversBowledDecimal : 0;
    return {
      ...row,
      oversFacedDecimal: Number(row.oversFacedDecimal.toFixed(3)),
      oversBowledDecimal: Number(row.oversBowledDecimal.toFixed(3)),
      netRunRate: Number((forRate - againstRate).toFixed(3)),
    };
  });

  return rows.sort((a, b) => {
    for (const criterion of config.tieBreakers) {
      if (criterion === 'points' && b.points !== a.points) return b.points - a.points;
      if (criterion === 'wins' && b.won !== a.won) return b.won - a.won;
      if (criterion === 'net_run_rate' && b.netRunRate !== a.netRunRate) {
        return b.netRunRate - a.netRunRate;
      }
      if (criterion === 'head_to_head') {
        const h2h = headToHeadWinner(a.franchiseId, b.franchiseId);
        if (h2h !== 0) return h2h;
      }
    }
    return b.points - a.points || b.netRunRate - a.netRunRate;
  });
}

export function computeTournamentPlayerStats(params: {
  tournamentId: string;
  players: Player[];
  matches: Match[];
  ballsByMatch: Record<string, BallEvent[]>;
  config: TournamentConfig;
}): PlayerTournamentStats[] {
  const { tournamentId, players, matches, ballsByMatch, config } = params;
  const statsMap = new Map<string, PlayerTournamentStats>();

  for (const p of players) {
    statsMap.set(p.id, {
      playerId: p.id,
      tournamentId,
      franchiseId: p.soldToFranchiseId ?? null,
      matches: 0,
      inningsBatted: 0,
      runs: 0,
      ballsFaced: 0,
      notOuts: 0,
      battingAverage: 0,
      strikeRate: 0,
      highestScoreRuns: 0,
      highestScoreNotOut: false,
      highestScoreDisplay: '0',
      fours: 0,
      sixes: 0,
      inningsBowled: 0,
      wickets: 0,
      ballsBowled: 0,
      runsConceded: 0,
      bowlingAverage: 0,
      economyRate: 0,
      bestBowlingWickets: 0,
      bestBowlingRuns: 9999,
      bestBowlingDisplay: '0/0',
      catches: 0,
      stumpings: 0,
      runOuts: 0,
      playerOfMatchAwards: 0,
      mvpPoints: 0,
      superOver: {
        runs: 0,
        ballsFaced: 0,
        wickets: 0,
        ballsBowled: 0,
        runsConceded: 0,
      },
      updatedAt: Date.now(),
    });
  }

  for (const match of matches) {
    if ((match.matchType && match.matchType !== 'tournament') || match.isStandalone) {
      continue;
    }
    if (match.status !== 'completed' && match.status !== 'super_over' && match.status !== 'live') {
      continue;
    }

    const matchPlayersSeen = new Set<string>();
    const matchBalls = ballsByMatch[match.id] ?? [];
    const regBalls = matchBalls.filter((b) => !b.isSuperOver);
    const soBalls = matchBalls.filter((b) => Boolean(b.isSuperOver));

    if (match.playerOfMatchId && statsMap.has(match.playerOfMatchId)) {
      const pom = statsMap.get(match.playerOfMatchId)!;
      pom.playerOfMatchAwards += 1;
    }

    // Track per-match innings for highest score / best bowling
    const perMatchBat = new Map<string, { runs: number; isOut: boolean }>();
    const perMatchBowl = new Map<string, { wickets: number; runs: number }>();

    const byInnings = new Map<string, BallEvent[]>();
    for (const b of regBalls) {
      const arr = byInnings.get(b.inningsId) ?? [];
      arr.push(b);
      byInnings.set(b.inningsId, arr);
    }

    for (const innBalls of byInnings.values()) {
      const teamSize = getMatchPlayingTeamSize(match, config);
      const computed = computeInningsStateFromBalls(innBalls, {
        maxBalls: (match.oversPerInnings ?? config.oversPerInnings) * 6,
        maxWickets: Math.max(1, teamSize - 1),
        config,
      });

      for (const line of Object.values(computed.batting)) {
        const st = statsMap.get(line.playerId);
        if (!st) continue;
        matchPlayersSeen.add(line.playerId);
        st.inningsBatted += 1;
        st.runs += line.runs;
        st.ballsFaced += line.balls;
        if (!line.isOut) st.notOuts += 1;
        st.fours += line.fours;
        st.sixes += line.sixes;

        const prev = perMatchBat.get(line.playerId);
        if (!prev || line.runs > prev.runs) {
          perMatchBat.set(line.playerId, { runs: line.runs, isOut: line.isOut });
        }
      }

      for (const line of Object.values(computed.bowling)) {
        const st = statsMap.get(line.playerId);
        if (!st) continue;
        matchPlayersSeen.add(line.playerId);
        st.inningsBowled += 1;
        st.wickets += line.wickets;
        st.ballsBowled += line.legalBalls;
        st.runsConceded += line.runsConceded;

        const prev = perMatchBowl.get(line.playerId);
        if (
          !prev ||
          line.wickets > prev.wickets ||
          (line.wickets === prev.wickets && line.runsConceded < prev.runs)
        ) {
          perMatchBowl.set(line.playerId, { wickets: line.wickets, runs: line.runsConceded });
        }
      }

      for (const ball of innBalls) {
        if (ball.isWicket && ball.fielderPlayerId && statsMap.has(ball.fielderPlayerId)) {
          const fielder = statsMap.get(ball.fielderPlayerId)!;
          matchPlayersSeen.add(ball.fielderPlayerId);
          if (ball.dismissalType === 'caught') fielder.catches += 1;
          else if (ball.dismissalType === 'stumped') fielder.stumpings += 1;
          else if (ball.dismissalType === 'run_out') fielder.runOuts += 1;
        }
      }
    }

    for (const [pid, rec] of perMatchBat.entries()) {
      const st = statsMap.get(pid);
      if (!st) continue;
      if (
        rec.runs > st.highestScoreRuns ||
        (rec.runs === st.highestScoreRuns && !rec.isOut && st.highestScoreNotOut === false)
      ) {
        st.highestScoreRuns = rec.runs;
        st.highestScoreNotOut = !rec.isOut;
        st.highestScoreDisplay = `${rec.runs}${!rec.isOut && rec.runs > 0 ? '*' : ''}`;
      }
    }

    for (const [pid, rec] of perMatchBowl.entries()) {
      const st = statsMap.get(pid);
      if (!st) continue;
      if (
        rec.wickets > st.bestBowlingWickets ||
        (rec.wickets === st.bestBowlingWickets && rec.runs < st.bestBowlingRuns)
      ) {
        st.bestBowlingWickets = rec.wickets;
        st.bestBowlingRuns = rec.runs;
        st.bestBowlingDisplay = `${rec.wickets}/${rec.runs}`;
      }
    }

    for (const pid of matchPlayersSeen) {
      const st = statsMap.get(pid);
      if (st) st.matches += 1;
    }

    // Separate Super Over statistics
    for (const ball of soBalls) {
      const bat = statsMap.get(ball.strikerPlayerId);
      if (bat) {
        bat.superOver.runs += ball.runsBat;
        if (ball.extraType !== 'wide' && ball.extraType !== 'penalty') {
          bat.superOver.ballsFaced += 1;
        }
      }
      const bowl = statsMap.get(ball.bowlerPlayerId);
      if (bowl && ball.extraType !== 'penalty') {
        if (ball.isLegalDelivery) bowl.superOver.ballsBowled += 1;
        bowl.superOver.runsConceded +=
          ball.extraType === 'bye' || ball.extraType === 'leg_bye' ? 0 : ball.totalRuns;
        if (ball.isWicket && doesBowlerGetWicketCredit(ball.dismissalType)) {
          bowl.superOver.wickets += 1;
        }
      }
    }
  }

  return Array.from(statsMap.values()).map((st) => {
    const dismissals = Math.max(0, st.inningsBatted - st.notOuts);
    const battingAverage =
      dismissals > 0 ? Number((st.runs / dismissals).toFixed(2)) : st.runs > 0 ? st.runs : 0;
    const strikeRate =
      st.ballsFaced > 0 ? Number(((st.runs * 100) / st.ballsFaced).toFixed(2)) : 0;
    const bowlingAverage =
      st.wickets > 0 ? Number((st.runsConceded / st.wickets).toFixed(2)) : 0;
    const oversBowled = st.ballsBowled / 6;
    const economyRate =
      oversBowled > 0 ? Number((st.runsConceded / oversBowled).toFixed(2)) : 0;
    const mvpPoints =
      st.runs +
      st.fours * 1 +
      st.sixes * 2 +
      st.wickets * 25 +
      (st.catches + st.stumpings + st.runOuts) * 10 +
      st.playerOfMatchAwards * 25;

    return {
      ...st,
      battingAverage,
      strikeRate,
      bowlingAverage,
      economyRate,
      bestBowlingRuns: st.bestBowlingRuns === 9999 ? 0 : st.bestBowlingRuns,
      mvpPoints,
    };
  });
}

export function computeOverallPlayerStats(params: {
  tournamentMatches: Array<{ match: Match; config?: TournamentConfig }>;
  standaloneMatches: Match[];
  ballsByMatch: Record<string, BallEvent[]>;
  playerProfilesById: Map<string, { fullName: string; role: Player['role']; sourcePlayerId?: string | null }>;
}): OverallPlayerStats[] {
  const statsMap = new Map<string, OverallPlayerStats>();

  const ensurePlayer = (rawId: string): OverallPlayerStats | null => {
    const profile = params.playerProfilesById.get(rawId);
    const canonicalId = profile?.sourcePlayerId || rawId;
    if (!statsMap.has(canonicalId)) {
      statsMap.set(canonicalId, {
        playerId: canonicalId,
        fullName: profile?.fullName ?? canonicalId,
        role: profile?.role ?? 'all_rounder',
        matches: 0,
        tournamentMatches: 0,
        practiceMatchesIncluded: 0,
        runs: 0,
        ballsFaced: 0,
        notOuts: 0,
        fours: 0,
        sixes: 0,
        wickets: 0,
        ballsBowled: 0,
        runsConceded: 0,
        catches: 0,
        stumpings: 0,
        runOuts: 0,
        strikeRate: 0,
        economyRate: 0,
        updatedAt: Date.now(),
      });
    }
    return statsMap.get(canonicalId) ?? null;
  };

  const allIncluded: Array<{ match: Match; config?: TournamentConfig; kind: 'tournament' | 'practice' }> = [];

  for (const item of params.tournamentMatches) {
    if (
      item.match.status === 'completed' &&
      (!item.match.matchType || item.match.matchType === 'tournament')
    ) {
      allIncluded.push({ match: item.match, config: item.config, kind: 'tournament' });
    }
  }

  for (const m of params.standaloneMatches) {
    if (m.status !== 'completed') continue;
    // Practice matches are ONLY included if Admin explicitly opted them into overall player stats!
    if (m.matchType === 'practice' && m.practiceConfig?.includeInOverallStats) {
      allIncluded.push({ match: m, kind: 'practice' });
    }
  }

  for (const { match, config, kind } of allIncluded) {
    const balls = (params.ballsByMatch[match.id] ?? []).filter((b) => !b.isSuperOver);
    const byInnings = new Map<string, BallEvent[]>();
    for (const b of balls) {
      const list = byInnings.get(b.inningsId) ?? [];
      list.push(b);
      byInnings.set(b.inningsId, list);
    }

    const seenInMatch = new Set<string>();
    const teamSize = getMatchPlayingTeamSize(match, config);

    for (const innBalls of byInnings.values()) {
      const summary = computeInningsStateFromBalls(innBalls, {
        maxBalls: (match.oversPerInnings ?? config?.oversPerInnings ?? 20) * 6,
        maxWickets: Math.max(1, teamSize - 1),
        isUnlimitedOvers: match.matchType === 'test',
        config,
      });

      for (const line of Object.values(summary.batting)) {
        const st = ensurePlayer(line.playerId);
        if (!st) continue;
        seenInMatch.add(st.playerId);
        st.runs += line.runs;
        st.ballsFaced += line.balls;
        if (!line.isOut) st.notOuts += 1;
        st.fours += line.fours;
        st.sixes += line.sixes;
      }

      for (const line of Object.values(summary.bowling)) {
        const st = ensurePlayer(line.playerId);
        if (!st) continue;
        seenInMatch.add(st.playerId);
        st.wickets += line.wickets;
        st.ballsBowled += line.legalBalls;
        st.runsConceded += line.runsConceded;
      }

      for (const ball of innBalls) {
        if (ball.isWicket && ball.fielderPlayerId) {
          const fielder = ensurePlayer(ball.fielderPlayerId);
          if (!fielder) continue;
          seenInMatch.add(fielder.playerId);
          if (ball.dismissalType === 'caught') fielder.catches += 1;
          else if (ball.dismissalType === 'stumped') fielder.stumpings += 1;
          else if (ball.dismissalType === 'run_out') fielder.runOuts += 1;
        }
      }
    }

    for (const pid of seenInMatch) {
      const st = statsMap.get(pid);
      if (!st) continue;
      st.matches += 1;
      if (kind === 'practice') st.practiceMatchesIncluded += 1;
      else st.tournamentMatches += 1;
    }
  }

  return Array.from(statsMap.values()).map((st) => ({
    ...st,
    strikeRate: st.ballsFaced > 0 ? Number(((st.runs * 100) / st.ballsFaced).toFixed(2)) : 0,
    economyRate:
      st.ballsBowled > 0 ? Number(((st.runsConceded * 6) / st.ballsBowled).toFixed(2)) : 0,
  }));
}
