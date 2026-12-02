/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Award,
  Bell,
  Calendar,
  Download,
  Gavel,
  Radio,
  Shield,
  Sparkles,
  Trophy,
  WifiOff,
} from 'lucide-react';
import stadiumHeroImg from '../assets/images/stadium_broadcast_hero_1796154148377.jpg';
import trophyCrestImg from '../assets/images/cricket_trophy_crest_1796157261283.jpg';
import {
  AnimatedNumber,
  EmptyState,
  ErrorBanner,
  FirebaseSetupNotice,
  GlassPanel,
  MatchCentreSkeleton,
  RoleHeroBanner,
  formatCurrency,
  formatRoleLabel,
} from '../components/ui/BroadcastPrimitives';
import {
  HorizontalLeaderboardBars,
  ManhattanOverChart,
  PurseAllocationChart,
  RunComparisonWorm,
  type OverChartPoint,
} from '../components/ui/PremiumCharts';
import { useAuth } from '../contexts/AuthContext';
import { downloadTextFile, toCsv } from '../domain/backupAndExport';
import {
  computeInningsStateFromBalls,
  evaluateTestMatchOutcome,
  formatOversFromBalls,
} from '../domain/cricketEngine';
import {
  STANDALONE_TOURNAMENT_ID,
  getMatchPlayingTeamSize,
  normalizeTournamentConfig,
} from '../domain/tournamentConfig';
import { useConnectionStatus } from '../hooks/useConnectionStatus';
import { TRANSLATIONS } from '../i18n/translations';
import { isFirebaseConfigured } from '../lib/firebase';
import {
  subscribeCollection,
  subscribeIndependentTeams,
  subscribePublishedStandaloneMatches,
  subscribePublishedTournaments,
  subscribeValue,
} from '../services/rtdb';
import type {
  AuctionSession,
  BallEvent,
  BidRecord,
  DraftOrderRound,
  Franchise,
  IndependentTeam,
  Innings,
  Match,
  Player,
  PlayerTournamentStats,
  PointsTableRow,
  SuperOverRecord,
  Tournament,
  TournamentAnnouncement,
} from '../types/pitchpro';

type PublicTab =
  | 'live'
  | 'auction'
  | 'fixtures'
  | 'results'
  | 'points'
  | 'squads'
  | 'stats'
  | 'announcements';

function buildOverSeries(balls: BallEvent[]): OverChartPoint[] {
  const byOver = new Map<number, { runs: number; wickets: number }>();
  for (const b of balls) {
    const cur = byOver.get(b.overNumber) ?? { runs: 0, wickets: 0 };
    cur.runs += b.totalRuns;
    if (b.isWicket) cur.wickets += 1;
    byOver.set(b.overNumber, cur);
  }
  return Array.from(byOver.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([overNumber, data]) => ({
      overNumber,
      runs: data.runs,
      wickets: data.wickets,
    }));
}

export const LivePortalPage: React.FC = () => {
  const { language, profile } = useAuth();
  const { isOnline } = useConnectionStatus();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const t = TRANSLATIONS[language];

  const paramScope = searchParams.get('scope');
  const paramTournamentId = searchParams.get('tournamentId');
  const paramMatchId = searchParams.get('matchId');

  const [activeTab, setActiveTab] = useState<PublicTab>('live');
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState<string>(() => {
    if (paramScope === 'standalone') return STANDALONE_TOURNAMENT_ID;
    return paramTournamentId ?? '';
  });
  const [standaloneMatches, setStandaloneMatches] = useState<Match[]>([]);
  const [independentTeams, setIndependentTeams] = useState<IndependentTeam[]>([]);
  const [franchises, setFranchises] = useState<Franchise[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [auction, setAuction] = useState<AuctionSession | null>(null);
  const [bids, setBids] = useState<BidRecord[]>([]);
  const [draftRounds, setDraftRounds] = useState<Record<string, DraftOrderRound>>({});
  const [pointsRows, setPointsRows] = useState<PointsTableRow[]>([]);
  const [playerStats, setPlayerStats] = useState<PlayerTournamentStats[]>([]);
  const [announcements, setAnnouncements] = useState<TournamentAnnouncement[]>([]);
  const [rawInningsByMatch, setRawInningsByMatch] = useState<
    Record<string, Record<string, Innings>>
  >({});
  const [rawBallsByMatch, setRawBallsByMatch] = useState<
    Record<string, Record<string, BallEvent>>
  >({});
  const [rawSuperOversByMatch, setRawSuperOversByMatch] = useState<
    Record<string, Record<string, SuperOverRecord>>
  >({});
  const [standaloneInningsByMatch, setStandaloneInningsByMatch] = useState<
    Record<string, Record<string, Innings>>
  >({});
  const [standaloneBallsByMatch, setStandaloneBallsByMatch] = useState<
    Record<string, Record<string, BallEvent>>
  >({});
  const [standaloneSuperOversByMatch, setStandaloneSuperOversByMatch] = useState<
    Record<string, Record<string, SuperOverRecord>>
  >({});
  const [inspectedMatchId, setInspectedMatchId] = useState<string>(() => paramMatchId ?? '');
  const [selectedScorecardInningsId, setSelectedScorecardInningsId] = useState<string>('auto');
  const [loading, setLoading] = useState<boolean>(isFirebaseConfigured);
  const [subError, setSubError] = useState<string | null>(null);
  const [retrySeed, setRetrySeed] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isStandaloneMode = selectedTournamentId === STANDALONE_TOURNAMENT_ID;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (paramScope === 'standalone') {
      setSelectedTournamentId(STANDALONE_TOURNAMENT_ID);
    } else if (paramTournamentId) {
      setSelectedTournamentId(paramTournamentId);
    }
    if (paramMatchId) {
      setInspectedMatchId(paramMatchId);
      setActiveTab('live');
    }
  }, [paramScope, paramTournamentId, paramMatchId]);

  const isAuthenticatedOfficial = Boolean(
    profile && profile.role !== 'public_viewer' && profile.status === 'active'
  );
  const isAdminOrScorer = Boolean(
    profile && profile.status === 'active' && (profile.role === 'admin' || profile.role === 'scorer')
  );

  useEffect(() => {
    const unsub = subscribePublishedTournaments(
      isAuthenticatedOfficial,
      (list) => {
        const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
        setTournaments(sorted);
        setSelectedTournamentId((prev) => {
          if (prev === STANDALONE_TOURNAMENT_ID) return prev;
          if (prev && sorted.some((tr) => tr.id === prev)) return prev;
          if (sorted.length > 0) {
            const preferred =
              sorted.find((item) => item.status === 'live' || item.status === 'auction') ?? sorted[0];
            return preferred.id;
          }
          return prev;
        });
        setLoading(false);
        setSubError(null);
      },
      (err) => {
        setSubError(err.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [isAuthenticatedOfficial, retrySeed]);

  useEffect(() => {
    const onSubError = (err: Error) => setSubError(err.message);
    const unsubStandalone = subscribePublishedStandaloneMatches(
      isAdminOrScorer,
      (list) => {
        const sorted = [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        setStandaloneMatches(sorted);
        setSelectedTournamentId((prev) => {
          if (prev) return prev;
          if (sorted.length > 0) return STANDALONE_TOURNAMENT_ID;
          return prev;
        });
        setLoading(false);
      },
      onSubError
    );
    const unsubTeams = subscribeIndependentTeams(setIndependentTeams, onSubError);
    return () => {
      unsubStandalone();
      unsubTeams();
    };
  }, [isAdminOrScorer, retrySeed]);

  useEffect(() => {
    if (!selectedTournamentId || selectedTournamentId === STANDALONE_TOURNAMENT_ID) {
      setFranchises([]);
      setMatches([]);
      setPlayers([]);
      setAuction(null);
      setBids([]);
      setDraftRounds({});
      setPointsRows([]);
      setPlayerStats([]);
      setAnnouncements([]);
      setRawInningsByMatch({});
      setRawBallsByMatch({});
      setRawSuperOversByMatch({});
      return;
    }

    const onSubError = (err: Error) => setSubError(err.message);

    const subs = [
      subscribeCollection<Franchise>(`franchises/${selectedTournamentId}`, setFranchises, onSubError),
      subscribeCollection<Match>(`matches/${selectedTournamentId}`, setMatches, onSubError),
      subscribeCollection<Player>(`players/${selectedTournamentId}`, setPlayers, onSubError),
      subscribeValue<AuctionSession>(`auctions/${selectedTournamentId}`, setAuction, onSubError),
      subscribeCollection<BidRecord>(
        `bids/${selectedTournamentId}`,
        (list) => setBids([...list].sort((a, b) => b.timestamp - a.timestamp)),
        onSubError
      ),
      subscribeValue<Record<string, DraftOrderRound>>(
        `draftOrders/${selectedTournamentId}/rounds`,
        (v) => setDraftRounds(v ?? {}),
        onSubError
      ),
      subscribeCollection<PointsTableRow>(
        `pointsTable/${selectedTournamentId}`,
        setPointsRows,
        onSubError
      ),
      subscribeCollection<PlayerTournamentStats>(
        `playerStats/${selectedTournamentId}`,
        setPlayerStats,
        onSubError
      ),
      subscribeCollection<TournamentAnnouncement>(
        `announcements/${selectedTournamentId}`,
        (list) => setAnnouncements([...list].sort((a, b) => b.createdAt - a.createdAt)),
        onSubError
      ),
      subscribeValue<Record<string, Record<string, Innings>>>(
        `innings/${selectedTournamentId}`,
        (v) => setRawInningsByMatch(v ?? {}),
        onSubError
      ),
      subscribeValue<Record<string, Record<string, BallEvent>>>(
        `ballEvents/${selectedTournamentId}`,
        (v) => setRawBallsByMatch(v ?? {}),
        onSubError
      ),
      subscribeValue<Record<string, Record<string, SuperOverRecord>>>(
        `superOvers/${selectedTournamentId}`,
        (v) => setRawSuperOversByMatch(v ?? {}),
        onSubError
      ),
    ];

    return () => subs.forEach((u) => u());
  }, [selectedTournamentId, retrySeed]);

  useEffect(() => {
    if (!isStandaloneMode) {
      setStandaloneInningsByMatch({});
      return;
    }
    const targets = standaloneMatches.filter(
      (m) =>
        m.id === inspectedMatchId ||
        m.status === 'live' ||
        m.status === 'paused' ||
        m.status === 'innings_break' ||
        m.status === 'super_over' ||
        m.status === 'toss'
    );
    if (targets.length === 0) {
      setStandaloneInningsByMatch({});
      return;
    }
    const unsubs = targets.map((m) =>
      subscribeValue<Record<string, Innings>>(`standaloneInnings/${m.id}`, (val) => {
        setStandaloneInningsByMatch((prev) => ({ ...prev, [m.id]: val ?? {} }));
      })
    );
    return () => unsubs.forEach((u) => u());
  }, [isStandaloneMode, standaloneMatches, inspectedMatchId, retrySeed]);

  useEffect(() => {
    if (isStandaloneMode && (activeTab === 'auction' || activeTab === 'points' || activeTab === 'stats' || activeTab === 'announcements')) {
      setActiveTab('live');
    }
  }, [isStandaloneMode, activeTab]);

  const activeTournament = useMemo(() => {
    if (isStandaloneMode) {
      return {
        id: STANDALONE_TOURNAMENT_ID,
        name: 'Standalone Arena (Test · Friendly · Practice)',
        shortName: 'ARENA',
        seasonId: 'standalone',
        format: 'Test' as const,
        venueCity: 'Arena',
        status: 'live' as const,
        isPublished: true,
        config: normalizeTournamentConfig(),
        createdBy: 'system',
        createdAt: 0,
        updatedAt: 0,
      } satisfies Tournament;
    }
    return tournaments.find((item) => item.id === selectedTournamentId) ?? null;
  }, [tournaments, selectedTournamentId, isStandaloneMode]);

  const config = useMemo(
    () => normalizeTournamentConfig(activeTournament?.config),
    [activeTournament]
  );

  const effectiveMatches = isStandaloneMode ? standaloneMatches : matches;
  const effectiveRawInningsByMatch = isStandaloneMode ? standaloneInningsByMatch : rawInningsByMatch;
  const effectiveRawBallsByMatch = isStandaloneMode ? standaloneBallsByMatch : rawBallsByMatch;
  const effectiveRawSuperOversByMatch = isStandaloneMode
    ? standaloneSuperOversByMatch
    : rawSuperOversByMatch;

  const effectiveFranchises = useMemo(() => {
    if (!isStandaloneMode) return franchises;
    const byId = new Map<string, Franchise>();
    for (const team of independentTeams) {
      byId.set(team.id, {
        id: team.id,
        tournamentId: STANDALONE_TOURNAMENT_ID,
        name: team.name,
        shortCode: team.shortCode,
        city: team.city || 'Independent',
        primaryColor: team.primaryColor || '#D4AF37',
        secondaryColor: team.secondaryColor || '#0B162C',
        purseTotal: 0,
        purseRemaining: 0,
        maxSquadSize: 25,
        retainedCount: 0,
        status: 'active',
        createdAt: team.createdAt,
        updatedAt: team.updatedAt,
      });
    }
    for (const m of standaloneMatches) {
      if (!byId.has(m.homeFranchiseId)) {
        byId.set(m.homeFranchiseId, {
          id: m.homeFranchiseId,
          tournamentId: STANDALONE_TOURNAMENT_ID,
          name: m.homeTeamName ?? m.homeFranchiseId,
          shortCode: m.homeTeamShortCode ?? (m.homeTeamName ?? 'HOM').slice(0, 3).toUpperCase(),
          city: m.venue,
          primaryColor: '#D4AF37',
          secondaryColor: '#0B162C',
          purseTotal: 0,
          purseRemaining: 0,
          maxSquadSize: 25,
          retainedCount: 0,
          status: 'active',
          createdAt: m.createdAt,
          updatedAt: m.updatedAt,
        });
      }
      if (!byId.has(m.awayFranchiseId)) {
        byId.set(m.awayFranchiseId, {
          id: m.awayFranchiseId,
          tournamentId: STANDALONE_TOURNAMENT_ID,
          name: m.awayTeamName ?? m.awayFranchiseId,
          shortCode: m.awayTeamShortCode ?? (m.awayTeamName ?? 'AWY').slice(0, 3).toUpperCase(),
          city: m.venue,
          primaryColor: '#38BDF8',
          secondaryColor: '#0B162C',
          purseTotal: 0,
          purseRemaining: 0,
          maxSquadSize: 25,
          retainedCount: 0,
          status: 'active',
          createdAt: m.createdAt,
          updatedAt: m.updatedAt,
        });
      }
    }
    return Array.from(byId.values());
  }, [isStandaloneMode, franchises, independentTeams, standaloneMatches]);

  const effectivePlayers = useMemo(() => {
    if (!isStandaloneMode) return players;
    const list: Player[] = [];
    for (const team of independentTeams) {
      for (const p of Object.values(team.players ?? {})) {
        list.push({
          id: p.id,
          tournamentId: STANDALONE_TOURNAMENT_ID,
          fullName: p.fullName,
          jerseyNumber: p.jerseyNumber ?? null,
          role: p.role,
          battingStyle: p.battingStyle,
          bowlingStyle: p.bowlingStyle,
          nationality: 'Independent',
          isOverseas: false,
          marqueeSet: team.teamCategory.toUpperCase(),
          basePrice: 0,
          auctionStatus: 'sold',
          soldToFranchiseId: team.id,
          soldPrice: 0,
          stats: {
            matches: 0,
            runs: 0,
            wickets: 0,
            strikeRate: 0,
            economy: 0,
            highestScore: '0',
            bestBowling: '0/0',
          },
          createdAt: team.createdAt,
          updatedAt: team.updatedAt,
        });
      }
    }
    return list;
  }, [isStandaloneMode, players, independentTeams]);

  const franchiseMap = useMemo(
    () => new Map(effectiveFranchises.map((f) => [f.id, f])),
    [effectiveFranchises]
  );
  const playerMap = useMemo(
    () => new Map(effectivePlayers.map((p) => [p.id, p])),
    [effectivePlayers]
  );
  const playerNames = useMemo(
    () => new Map(effectivePlayers.map((p) => [p.id, p.fullName])),
    [effectivePlayers]
  );

  const liveMatches = useMemo(
    () =>
      effectiveMatches
        .filter(
          (m) =>
            m.status === 'live' ||
            m.status === 'paused' ||
            m.status === 'innings_break' ||
            m.status === 'super_over' ||
            m.status === 'toss'
        )
        .sort((a, b) => a.matchNumber - b.matchNumber),
    [effectiveMatches]
  );
  const upcomingFixtures = useMemo(
    () =>
      effectiveMatches
        .filter((m) => m.status === 'scheduled')
        .sort((a, b) => a.matchNumber - b.matchNumber),
    [effectiveMatches]
  );
  const completedResults = useMemo(
    () =>
      effectiveMatches
        .filter((m) => m.status === 'completed' || m.status === 'abandoned')
        .sort((a, b) => b.matchNumber - a.matchNumber),
    [effectiveMatches]
  );

  const sortedStandings = useMemo(
    () =>
      [...pointsRows].sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.won !== a.won) return b.won - a.won;
        return b.netRunRate - a.netRunRate;
      }),
    [pointsRows]
  );

  const sortedStats = useMemo(
    () => [...playerStats].sort((a, b) => b.mvpPoints - a.mvpPoints),
    [playerStats]
  );
  const topScorers = useMemo(
    () => [...playerStats].sort((a, b) => b.runs - a.runs).slice(0, 10),
    [playerStats]
  );
  const topBowlers = useMemo(
    () => [...playerStats].sort((a, b) => b.wickets - a.wickets).slice(0, 10),
    [playerStats]
  );

  const inspectedMatch = useMemo(() => {
    const candidate = effectiveMatches.find((m) => m.id === inspectedMatchId);
    if (candidate) return candidate;
    return liveMatches[0] ?? completedResults[0] ?? effectiveMatches[0] ?? null;
  }, [effectiveMatches, inspectedMatchId, liveMatches, completedResults]);

  useEffect(() => {
    if (!isStandaloneMode || !inspectedMatch) {
      setStandaloneBallsByMatch({});
      setStandaloneSuperOversByMatch({});
      return;
    }
    const mId = inspectedMatch.id;
    const unsubInnings = subscribeValue<Record<string, Innings>>(
      `standaloneInnings/${mId}`,
      (val) => setStandaloneInningsByMatch((prev) => ({ ...prev, [mId]: val ?? {} }))
    );
    const unsubBalls = subscribeValue<Record<string, BallEvent>>(
      `standaloneBallEvents/${mId}`,
      (val) => setStandaloneBallsByMatch((prev) => ({ ...prev, [mId]: val ?? {} }))
    );
    const unsubSO = subscribeValue<Record<string, SuperOverRecord>>(
      `standaloneSuperOvers/${mId}`,
      (val) => setStandaloneSuperOversByMatch((prev) => ({ ...prev, [mId]: val ?? {} }))
    );
    return () => {
      unsubInnings();
      unsubBalls();
      unsubSO();
    };
  }, [isStandaloneMode, inspectedMatch?.id, retrySeed]);

  useEffect(() => {
    setSelectedScorecardInningsId('auto');
  }, [inspectedMatch?.id]);

  const inspectedInnings = useMemo(() => {
    if (!inspectedMatch) return [];
    return Object.values(effectiveRawInningsByMatch[inspectedMatch.id] ?? {}).sort((a, b) => {
      if (a.isSuperOver !== b.isSuperOver) return a.isSuperOver ? 1 : -1;
      return (a.superOverNumber ?? 0) - (b.superOverNumber ?? 0) || a.inningsNumber - b.inningsNumber;
    });
  }, [inspectedMatch, effectiveRawInningsByMatch]);

  const inspectedBalls = useMemo(() => {
    if (!inspectedMatch) return [];
    return Object.values(effectiveRawBallsByMatch[inspectedMatch.id] ?? {}).sort(
      (a, b) => a.sequenceNumber - b.sequenceNumber
    );
  }, [inspectedMatch, effectiveRawBallsByMatch]);

  const inspectedSuperOvers = useMemo(() => {
    if (!inspectedMatch) return [];
    return Object.values(effectiveRawSuperOversByMatch[inspectedMatch.id] ?? {}).sort(
      (a, b) => a.superOverNumber - b.superOverNumber
    );
  }, [inspectedMatch, effectiveRawSuperOversByMatch]);

  const primaryRegulationInnings = useMemo(
    () => inspectedInnings.filter((i) => !i.isSuperOver),
    [inspectedInnings]
  );

  const isInspectedTestMatch = Boolean(
    inspectedMatch &&
      (inspectedMatch.matchType === 'test' || (!isStandaloneMode && activeTournament?.format === 'Test'))
  );

  const inspectedTestOutcome = useMemo(() => {
    if (!inspectedMatch || !isInspectedTestMatch) return null;
    const shortCodes = new Map<string, string>(
      effectiveFranchises.map((f) => [f.id, f.shortCode])
    );
    return evaluateTestMatchOutcome({
      match: inspectedMatch,
      innings: primaryRegulationInnings,
      teamShortCodesById: shortCodes,
      config,
    });
  }, [inspectedMatch, isInspectedTestMatch, primaryRegulationInnings, config, effectiveFranchises]);

  const resolvedScorecardInnings = useMemo(() => {
    if (inspectedInnings.length === 0) return [];
    if (selectedScorecardInningsId === 'all') return inspectedInnings;
    const matched = inspectedInnings.find((i) => i.id === selectedScorecardInningsId);
    if (matched) return [matched];
    const activeInn =
      inspectedInnings.find((i) => !i.isCompleted) ?? inspectedInnings[inspectedInnings.length - 1];
    return activeInn ? [activeInn] : inspectedInnings;
  }, [inspectedInnings, selectedScorecardInningsId]);

  const inspectedMatchTeamSize = getMatchPlayingTeamSize(inspectedMatch, config);

  const wormSeries1 = useMemo(() => {
    const inn1 = primaryRegulationInnings[0];
    if (!inn1) return [];
    return buildOverSeries(inspectedBalls.filter((b) => b.inningsId === inn1.id));
  }, [primaryRegulationInnings, inspectedBalls]);

  const wormSeries2 = useMemo(() => {
    const inn2 = primaryRegulationInnings[1];
    if (!inn2) return [];
    return buildOverSeries(inspectedBalls.filter((b) => b.inningsId === inn2.id));
  }, [primaryRegulationInnings, inspectedBalls]);

  const currentAuctionPlayer = auction?.currentPlayerId
    ? playerMap.get(auction.currentPlayerId) ?? null
    : null;
  const highestBidFranchise = auction?.highestBidderFranchiseId
    ? franchiseMap.get(auction.highestBidderFranchiseId) ?? null
    : null;
  const auctionCountdown = auction?.countdownEndsAt
    ? Math.max(0, Math.ceil((auction.countdownEndsAt - nowMs) / 1000))
    : 0;

  const activeDraftRound = useMemo(
    () => Object.values(draftRounds).find((r) => r.status === 'active') ?? null,
    [draftRounds]
  );

  const purseChartItems = useMemo(
    () =>
      effectiveFranchises.map((f) => ({
        label: f.shortCode,
        sublabel: f.name,
        spent: Math.max(0, f.purseTotal - f.purseRemaining),
        remaining: f.purseRemaining,
        cap: f.purseTotal || config.franchisePurseCap,
      })),
    [effectiveFranchises, config.franchisePurseCap]
  );

  const exportPublicPointsCsv = () => {
    if (!activeTournament) return;
    const isTestFmt = activeTournament.format === 'Test';
    const csv = toCsv(
      isTestFmt
        ? ['Pos', 'Franchise', 'Played', 'Won', 'Lost', 'Draws', 'Tied', 'NR', 'NRR', 'Points']
        : ['Pos', 'Franchise', 'Played', 'Won', 'Lost', 'Tied', 'NR', 'NRR', 'Points'],
      sortedStandings.map((r, idx) =>
        isTestFmt
          ? [
              idx + 1,
              franchiseMap.get(r.franchiseId)?.name ?? r.franchiseId,
              r.played,
              r.won,
              r.lost,
              r.draws ?? 0,
              r.tied,
              r.noResult,
              r.netRunRate,
              r.points,
            ]
          : [
              idx + 1,
              franchiseMap.get(r.franchiseId)?.name ?? r.franchiseId,
              r.played,
              r.won,
              r.lost,
              r.tied,
              r.noResult,
              r.netRunRate,
              r.points,
            ]
      )
    );
    downloadTextFile(
      `${activeTournament.shortName.toLowerCase()}-points-table.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const exportPublicStatsCsv = () => {
    if (!activeTournament) return;
    const csv = toCsv(
      ['Player', 'Matches', 'Runs', 'Avg', 'SR', 'Wickets', 'Econ', 'MVP', 'SuperOverRuns', 'SuperOverWkts'],
      sortedStats.map((st) => [
        playerMap.get(st.playerId)?.fullName ?? st.playerId,
        st.matches,
        st.runs,
        st.battingAverage,
        st.strikeRate,
        st.wickets,
        st.economyRate,
        st.mvpPoints,
        st.superOver.runs,
        st.superOver.wickets,
      ])
    );
    downloadTextFile(
      `${activeTournament.shortName.toLowerCase()}-player-stats.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const soldCount = players.filter((p) => p.auctionStatus === 'sold').length;
  const countdownRatio =
    config.bidCountdownSeconds > 0
      ? Math.min(1, Math.max(0, auctionCountdown / config.bidCountdownSeconds))
      : 0;
  const ringCircumference = 2 * Math.PI * 26;

  return (
    <div className="space-y-6">
      <FirebaseSetupNotice />

      {!isOnline && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-xl border border-amber-400/35 bg-amber-950/45 px-4 py-3 text-xs font-medium text-amber-100"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
          <span>
            You are offline. Viewing cached broadcast data — live match balls and auction bids will
            resume automatically once internet connection returns.
          </span>
        </div>
      )}

      {subError && (
        <ErrorBanner
          title="Broadcast Stream Interrupted"
          message={subError}
          onRetry={() => {
            setSubError(null);
            setLoading(true);
            setRetrySeed((s) => s + 1);
          }}
          onDismiss={() => setSubError(null)}
        />
      )}

      {/* Broadcast Hero Frame */}
      <RoleHeroBanner
        kicker="Public Broadcast Portal · Open Access"
        title={t.slogan}
        subtitle="Follow live ball-by-ball match scorecards, Manhattan & worm charts, auction room spotlights, NRR standings, and tournament leaderboards without login."
        imageSrc={stadiumHeroImg}
        imageAlt="International cricket stadium floodlights"
        rightSlot={
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            {(tournaments.length > 0 || standaloneMatches.length > 0 || isStandaloneMode) && (
              <label className="block text-xs text-slate-300">
                <span className="sr-only">Select Tournament or Standalone Arena</span>
                <select
                  value={selectedTournamentId}
                  onChange={(e) => {
                    setSelectedTournamentId(e.target.value);
                    setInspectedMatchId('');
                  }}
                  className="min-h-[44px] rounded-xl border border-[#D4AF37]/30 bg-[#050A14]/90 px-4 text-sm font-medium text-white focus:border-[#D4AF37] focus:outline-none"
                >
                  {tournaments.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.format})
                    </option>
                  ))}
                  {(standaloneMatches.length > 0 || isStandaloneMode) && (
                    <option value={STANDALONE_TOURNAMENT_ID}>
                      Standalone Arena ({standaloneMatches.length} Matches · Test / Friendly / Practice)
                    </option>
                  )}
                </select>
              </label>
            )}

            {!profile && (
              <Link
                to="/login"
                className="gold-metallic-btn inline-flex min-h-[44px] items-center justify-center rounded-xl px-5 py-2.5 text-sm font-semibold transition whitespace-nowrap"
              >
                Official / Franchise {t.signIn}
              </Link>
            )}
          </div>
        }
      />

      {/* Tournament / Standalone Summary Strip */}
      {activeTournament && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <GlassPanel accent="gold" className="p-4 sm:p-5">
            <p className="text-xs text-[#F4D576]">
              {isStandaloneMode ? 'Broadcast Arena' : t.activeTournament}
            </p>
            <p className="mt-1 font-display text-base font-bold text-white truncate">
              {activeTournament.name}
            </p>
            <p className="mt-1.5 text-xs text-slate-300">
              {isStandaloneMode
                ? 'Test · Friendly · Practice'
                : `${activeTournament.format} · ${config.oversPerInnings} Overs · `}
              <span className="capitalize text-[#F4D576]">{activeTournament.status}</span>
            </p>
          </GlassPanel>
          <GlassPanel accent="obsidian" className="p-4 sm:p-5">
            <p className="text-xs text-slate-400">
              {isStandaloneMode ? 'Independent Teams' : 'Franchises'}
            </p>
            <p className="mt-1 text-2xl font-bold text-white">
              <AnimatedNumber value={effectiveFranchises.length} />
            </p>
            <p className="mt-1 text-xs text-slate-300">
              {isStandaloneMode
                ? 'Non-franchise clubs'
                : `Cap ${formatCurrency(config.franchisePurseCap, config.currencyCode)}`}
            </p>
          </GlassPanel>
          <GlassPanel accent="obsidian" className="p-4 sm:p-5">
            <p className="text-xs text-slate-400">
              {isStandaloneMode ? 'Rostered Players' : 'Registered Players'}
            </p>
            <p className="mt-1 text-2xl font-bold text-white">
              <AnimatedNumber value={effectivePlayers.length} />
            </p>
            <p className="mt-1 text-xs text-slate-300">
              {isStandaloneMode ? (
                'Independent squads'
              ) : (
                <>
                  <AnimatedNumber value={soldCount} /> {t.soldCount}
                </>
              )}
            </p>
          </GlassPanel>
          <GlassPanel accent="obsidian" className="p-4 sm:p-5">
            <p className="text-xs text-slate-400">Match Schedule</p>
            <p className="mt-1 text-2xl font-bold text-white">
              <AnimatedNumber value={effectiveMatches.length} />
            </p>
            <p className="mt-1 text-xs text-slate-300">
              <AnimatedNumber value={liveMatches.length} /> Live ·{' '}
              <AnimatedNumber value={completedResults.length} /> Completed
            </p>
          </GlassPanel>
        </div>
      )}

      {/* Segmented Public Portal Views */}
      <div className="broadcast-glass-obsidian flex items-center gap-1.5 overflow-x-auto rounded-2xl p-1.5">
        {(isStandaloneMode
          ? ([
              ['live', t.liveMatches],
              ['fixtures', t.fixtures],
              ['results', t.results],
              ['squads', 'Independent Squads'],
            ] as const)
          : ([
              ['live', t.liveMatches],
              ['auction', t.auctionUpdates],
              ['fixtures', t.fixtures],
              ['results', t.results],
              ['points', t.pointsTable],
              ['squads', t.squadsPublic],
              ['stats', t.playerStats],
              ['announcements', `${t.announcements} (${announcements.length})`],
            ] as const)
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`min-h-[44px] rounded-xl px-4 py-2 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
              activeTab === key
                ? 'gold-metallic-btn shadow-md'
                : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Active Tab Content */}
      {loading ? (
        <MatchCentreSkeleton />
      ) : !activeTournament ? (
        <EmptyState
          icon={<Trophy className="h-5 w-5" />}
          title={t.noTournamentPublished}
          description="Once an Administrator publishes a tournament in PitchPro, live match updates, auction status, fixtures, and points standings will appear here automatically."
          actionLabel={profile?.role === 'admin' ? 'Open Admin Command Center' : undefined}
          onAction={profile?.role === 'admin' ? () => navigate('/admin') : undefined}
        />
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18 }}
          >
            {/* LIVE MATCHES + SCORECARD CENTER */}
            {activeTab === 'live' && (
              <div className="space-y-6">
                {liveMatches.length === 0 ? (
                  <EmptyState
                    icon={<Radio className="h-5 w-5" />}
                    title="No Matches Currently Live"
                    description={`No fixtures in ${activeTournament.name} are in live play right now. Inspect completed scorecards below or check Fixtures.`}
                  />
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {liveMatches.map((match) => {
                      const home = franchiseMap.get(match.homeFranchiseId);
                      const away = franchiseMap.get(match.awayFranchiseId);
                      const mInnings = Object.values(effectiveRawInningsByMatch[match.id] ?? {})
                        .filter((i) => !i.isSuperOver)
                        .sort((a, b) => a.inningsNumber - b.inningsNumber);
                      const isInspected = inspectedMatch?.id === match.id;
                      const matchTeamCount = getMatchPlayingTeamSize(match, config);
                      return (
                        <GlassPanel
                          key={match.id}
                          accent={isInspected ? 'gold' : 'obsidian'}
                          className="p-5 space-y-3.5 transition hover:border-[#D4AF37]/45"
                        >
                          <div className="flex items-center justify-between text-xs text-slate-300">
                            <span>
                              Match #{match.matchNumber} ·{' '}
                              {match.matchType ? match.matchType.toUpperCase() : formatRoleLabel(match.stage)} ·{' '}
                              {matchTeamCount}-a-side
                            </span>
                            <span className="inline-flex items-center gap-1.5 font-semibold text-[#F4D576] uppercase">
                              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                              {formatRoleLabel(match.status)}
                            </span>
                          </div>
                          <div className="space-y-2">
                            {[home?.id ?? match.homeFranchiseId, away?.id ?? match.awayFranchiseId].map(
                              (fId) => {
                                const team = franchiseMap.get(fId);
                                const teamInns = mInnings.filter((i) => i.battingFranchiseId === fId);
                                return (
                                  <div
                                    key={fId}
                                    className="flex items-center justify-between gap-3"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <span
                                        className="h-3 w-3 rounded-sm shrink-0"
                                        style={{ backgroundColor: team?.primaryColor ?? '#D4AF37' }}
                                      />
                                      <span className="font-display text-lg font-bold text-white truncate">
                                        {team?.name ?? fId}
                                      </span>
                                    </div>
                                    <span className="font-mono-tabular text-base sm:text-lg font-bold text-[#F4D576] shrink-0 text-right">
                                      {teamInns.length > 0
                                        ? teamInns
                                            .map(
                                              (ti) =>
                                                `${ti.runs}/${ti.wickets}${ti.declared ? 'd' : ''} (${formatOversFromBalls(ti.legalBalls)})`
                                            )
                                            .join(' & ')
                                        : 'Yet to bat'}
                                    </span>
                                  </div>
                                );
                              }
                            )}
                          </div>
                          <div className="flex items-center justify-between border-t border-white/10 pt-3 text-xs text-slate-300">
                            <span className="truncate">Venue: {match.venue}</span>
                            <button
                              type="button"
                              onClick={() => setInspectedMatchId(match.id)}
                              className="min-h-[36px] rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/15 px-3 font-semibold text-[#F4D576] hover:bg-[#D4AF37]/25 whitespace-nowrap"
                            >
                              {isInspected ? 'Viewing Scorecard' : 'Open Scorecard →'}
                            </button>
                          </div>
                        </GlassPanel>
                      );
                    })}
                  </div>
                )}

                {/* Live / Completed Match Detailed Scorecard Viewer */}
                {inspectedMatch && inspectedInnings.length > 0 && (
                  <GlassPanel accent="obsidian" className="p-6 space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                      <div>
                        <p className="text-xs font-semibold tracking-wider text-[#F4D576]">
                          Match #{inspectedMatch.matchNumber} Broadcast Scorecard · {inspectedMatch.venue} ·{' '}
                          {inspectedMatchTeamSize}-a-side
                          {inspectedMatch.matchType === 'practice' && ' · PRACTICE MATCH'}
                        </p>
                        <h2 className="mt-0.5 font-display text-xl sm:text-2xl font-bold text-white">
                          {franchiseMap.get(inspectedMatch.homeFranchiseId)?.name ??
                            inspectedMatch.homeTeamName ??
                            'Home'}{' '}
                          vs{' '}
                          {franchiseMap.get(inspectedMatch.awayFranchiseId)?.name ??
                            inspectedMatch.awayTeamName ??
                            'Away'}
                        </h2>
                      </div>
                      {inspectedMatch.resultSummary && (
                        <span className="rounded-xl border border-[#D4AF37]/35 bg-[#D4AF37]/15 px-3.5 py-1.5 text-xs font-semibold text-[#F4D576]">
                          {inspectedMatch.resultSummary}
                        </span>
                      )}
                    </div>

                    {isInspectedTestMatch && inspectedTestOutcome && (
                      <div className="rounded-xl border border-amber-400/30 bg-amber-950/25 p-4 text-xs space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#F4D576] uppercase tracking-wider">
                            Test Match Broadcast · Day {inspectedMatch.testState?.currentDay ?? 1} of{' '}
                            {inspectedMatch.testConfig?.durationDays ?? config.testConfig?.durationDays ?? 5}
                          </span>
                          <span className="font-mono-tabular font-semibold text-white">
                            {inspectedTestOutcome.leadSummary}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-4 text-slate-300 pt-1">
                          {[inspectedMatch.homeFranchiseId, inspectedMatch.awayFranchiseId].map((teamId) => {
                            const teamInns = primaryRegulationInnings.filter(
                              (i) => i.battingFranchiseId === teamId
                            );
                            const agg = inspectedTestOutcome.teamTotals[teamId] ?? 0;
                            return (
                              <span key={teamId} className="font-mono-tabular">
                                <strong className="text-white">
                                  {franchiseMap.get(teamId)?.shortCode ?? teamId}:
                                </strong>{' '}
                                {teamInns.length > 0
                                  ? teamInns
                                      .map((i) => `${i.runs}/${i.wickets}${i.declared ? 'd' : ''}`)
                                      .join(' & ')
                                  : '—'}{' '}
                                <span className="text-slate-400">(Agg {agg})</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {inspectedSuperOvers.length > 0 && (
                      <div className="rounded-xl border border-[#D4AF37]/35 bg-[#D4AF37]/10 p-3.5 text-xs text-[#F4D576] space-y-1">
                        {inspectedSuperOvers.map((so) => (
                          <p key={so.superOverNumber}>
                            <strong>Super Over #{so.superOverNumber}:</strong> {so.summary}
                          </p>
                        ))}
                      </div>
                    )}

                    {/* Multi-Innings Selector Tabs (up to 4 innings + Super Over + All View) */}
                    {inspectedInnings.length > 1 && (
                      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
                        {inspectedInnings.map((inn) => {
                          const activeInnId =
                            selectedScorecardInningsId === 'auto'
                              ? (inspectedInnings.find((i) => !i.isCompleted) ??
                                  inspectedInnings[inspectedInnings.length - 1])?.id
                              : selectedScorecardInningsId;
                          const isSelected = activeInnId === inn.id;
                          return (
                            <button
                              key={inn.id}
                              type="button"
                              onClick={() => setSelectedScorecardInningsId(inn.id)}
                              className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition border ${
                                isSelected
                                  ? 'gold-metallic-btn border-transparent'
                                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08] hover:text-white'
                              }`}
                            >
                              {franchiseMap.get(inn.battingFranchiseId)?.shortCode ?? 'TEAM'} ·{' '}
                              {inn.isSuperOver
                                ? `SO #${inn.superOverNumber}`
                                : `Inn ${inn.inningsNumber}`}{' '}
                              <span className="ml-1 font-mono-tabular opacity-90">
                                {inn.runs}/{inn.wickets}
                                {inn.declared ? 'd' : ''}
                              </span>
                              {inn.followOnInnings && (
                                <span className="ml-1 text-[10px] uppercase">(f/o)</span>
                              )}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => setSelectedScorecardInningsId('all')}
                          className={`rounded-xl px-3 py-2 text-xs font-semibold transition border ${
                            selectedScorecardInningsId === 'all'
                              ? 'border-[#D4AF37]/60 bg-[#D4AF37]/20 text-[#F4D576]'
                              : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
                          }`}
                        >
                          Show All ({inspectedInnings.length})
                        </button>
                      </div>
                    )}

                    {/* Analytics Charts Row */}
                    {(wormSeries1.length > 0 || wormSeries2.length > 0) && (
                      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                        <RunComparisonWorm
                          series1={wormSeries1}
                          series2={wormSeries2}
                          team1Label={
                            franchiseMap.get(primaryRegulationInnings[0]?.battingFranchiseId ?? '')
                              ?.shortCode ?? 'Inn 1'
                          }
                          team2Label={
                            franchiseMap.get(primaryRegulationInnings[1]?.battingFranchiseId ?? '')
                              ?.shortCode ?? 'Inn 2'
                          }
                        />
                        <ManhattanOverChart
                          overs={wormSeries2.length > 0 ? wormSeries2 : wormSeries1}
                          title={`Manhattan Scoring (${
                            franchiseMap.get(
                              (wormSeries2.length > 0
                                ? primaryRegulationInnings[1]
                                : primaryRegulationInnings[0]
                              )?.battingFranchiseId ?? ''
                            )?.shortCode ?? 'Innings'
                          })`}
                        />
                      </div>
                    )}

                    <div
                      className={`grid grid-cols-1 gap-6 ${
                        resolvedScorecardInnings.length > 1 ? 'lg:grid-cols-2' : ''
                      }`}
                    >
                      {resolvedScorecardInnings.map((inn) => {
                        const innBalls = inspectedBalls.filter((b) => b.inningsId === inn.id);
                        const summary = computeInningsStateFromBalls(innBalls, {
                          maxBalls: inn.maxBalls,
                          maxWickets: inn.isSuperOver
                            ? 2
                            : Math.max(1, inspectedMatchTeamSize - 1),
                          targetRuns: inn.targetRuns,
                          config,
                          playerNames,
                        });
                        return (
                          <div
                            key={inn.id}
                            className="rounded-xl border border-white/10 bg-[#050A14]/85 p-4 space-y-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                              <span className="font-display text-sm font-bold text-white">
                                {franchiseMap.get(inn.battingFranchiseId)?.shortCode ?? 'TEAM'} ·{' '}
                                {inn.isSuperOver
                                  ? `Super Over #${inn.superOverNumber}`
                                  : `Innings ${inn.inningsNumber}`}
                                {inn.followOnInnings ? ' (Follow-On)' : ''}
                                {inn.declared ? ' · Declared' : ''}
                              </span>
                              <span className="font-mono-tabular text-sm font-bold text-[#F4D576]">
                                {summary.runs}/{summary.wickets}
                                {inn.declared ? 'd' : ''} ({summary.oversDisplay} ov) · CRR{' '}
                                {summary.currentRunRate}
                              </span>
                            </div>

                            <div className="overflow-x-auto">
                              <table className="w-full text-left">
                                <thead className="text-[11px] text-slate-400 border-b border-white/[0.06]">
                                  <tr>
                                    <th className="py-1.5 font-medium">Batter</th>
                                    <th className="py-1.5 text-right font-medium">R</th>
                                    <th className="py-1.5 text-right font-medium">B</th>
                                    <th className="py-1.5 text-right font-medium">4s</th>
                                    <th className="py-1.5 text-right font-medium">6s</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-white/[0.04]">
                                  {Object.values(summary.batting).map((b) => (
                                    <tr key={b.playerId}>
                                      <td className="py-1.5 pr-2">
                                        <span className="text-white font-medium">
                                          {playerNames.get(b.playerId) ?? b.playerId}
                                        </span>
                                        <span className="block text-[11px] text-slate-400">
                                          {b.dismissalText}
                                        </span>
                                      </td>
                                      <td className="py-1.5 text-right font-mono-tabular font-semibold text-white">
                                        {b.runs}
                                      </td>
                                      <td className="py-1.5 text-right font-mono-tabular text-slate-300">
                                        {b.balls}
                                      </td>
                                      <td className="py-1.5 text-right font-mono-tabular text-slate-300">
                                        {b.fours}
                                      </td>
                                      <td className="py-1.5 text-right font-mono-tabular text-slate-300">
                                        {b.sixes}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>

                            <div className="border-t border-white/10 pt-2.5 overflow-x-auto">
                              <table className="w-full text-left text-slate-300">
                                <thead className="text-[11px] text-slate-400 border-b border-white/[0.06]">
                                  <tr>
                                    <th className="py-1 font-medium">Bowler</th>
                                    <th className="py-1 text-right font-medium">O-M-R-W</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-white/[0.04]">
                                  {Object.values(summary.bowling).map((bw) => (
                                    <tr key={bw.playerId}>
                                      <td className="py-1.5 text-white">
                                        {playerNames.get(bw.playerId) ?? bw.playerId}
                                      </td>
                                      <td className="py-1.5 text-right font-mono-tabular text-[#F4D576]">
                                        {formatOversFromBalls(bw.legalBalls)}-{bw.maidens}-
                                        {bw.runsConceded}-{bw.wickets}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>

                            {summary.fallOfWickets.length > 0 && (
                              <p className="border-t border-white/10 pt-2 text-[11px] text-slate-400 leading-relaxed">
                                <strong className="text-white">{t.fallOfWickets}:</strong>{' '}
                                {summary.fallOfWickets
                                  .map(
                                    (f) =>
                                      `${f.wicketNumber}-${f.scoreRuns} (${playerNames.get(f.dismissedPlayerId) ?? 'Batter'}, ${f.oversDisplay})`
                                  )
                                  .join(' · ')}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Ball-by-Ball Commentary Feed */}
                    {inspectedBalls.length > 0 && (
                      <div className="border-t border-white/10 pt-4">
                        <p className="text-xs font-semibold text-white">
                          Live {t.commentary} (Latest 20 Deliveries)
                        </p>
                        <div className="mt-2.5 max-h-48 space-y-1.5 overflow-y-auto text-xs text-slate-200 pr-1">
                          {[...inspectedBalls]
                            .reverse()
                            .slice(0, 20)
                            .map((b) => {
                              const isWicket = Boolean(b.isWicket);
                              const isBoundary = b.runsBat === 4 || b.runsBat === 6;
                              return (
                                <div
                                  key={b.id}
                                  className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2"
                                >
                                  <span>{b.commentary}</span>
                                  {(isWicket || isBoundary) && (
                                    <span
                                      className={`shrink-0 rounded px-2 py-0.5 font-mono-tabular text-[11px] font-bold ${
                                        isWicket
                                          ? 'bg-rose-500/25 text-rose-200'
                                          : 'bg-[#D4AF37]/25 text-[#F4D576]'
                                      }`}
                                    >
                                      {isWicket ? 'W' : b.runsBat}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </GlassPanel>
                )}
              </div>
            )}

            {/* LIVE AUCTION DESK */}
            {activeTab === 'auction' && (
              <div className="space-y-6">
                <GlassPanel accent="gold" className="p-6">
                  {!auction || auction.status === 'idle' ? (
                    <EmptyState
                      icon={<Gavel className="h-5 w-5" />}
                      title="Auction Desk Standing By"
                      description={`The auction hall for ${activeTournament.name} has ${players.length} registered players. Real-time bids appear here automatically when live.`}
                    />
                  ) : (
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={currentAuctionPlayer?.id ?? 'auction-standby'}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.22 }}
                        className="grid grid-cols-1 gap-6 md:grid-cols-12 items-center"
                      >
                        <div className="md:col-span-3 flex items-center gap-4">
                          <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
                            <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64">
                              <circle
                                cx="32"
                                cy="32"
                                r="26"
                                fill="none"
                                stroke="rgba(255,255,255,0.1)"
                                strokeWidth="4"
                              />
                              <circle
                                cx="32"
                                cy="32"
                                r="26"
                                fill="none"
                                stroke={auctionCountdown <= 5 && auctionCountdown > 0 ? '#F43F5E' : '#F3D37A'}
                                strokeWidth="4"
                                strokeLinecap="round"
                                strokeDasharray={ringCircumference}
                                strokeDashoffset={ringCircumference * (1 - countdownRatio)}
                              />
                            </svg>
                            <span className="absolute font-mono-tabular text-sm font-bold text-white">
                              {auctionCountdown}s
                            </span>
                          </div>
                          <div>
                            <p className="text-xs text-slate-400">Session</p>
                            <p className="mt-0.5 font-display text-xl font-bold text-[#F4D576] capitalize">
                              {auction.status} · Lot #{auction.lotNumber}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-300">Round {auction.roundNumber}</p>
                          </div>
                        </div>

                        <div className="md:col-span-5 flex items-center gap-4">
                          {currentAuctionPlayer?.photoDataUrl ? (
                            <img
                              src={currentAuctionPlayer.photoDataUrl}
                              alt={currentAuctionPlayer.fullName}
                              className="h-16 w-16 rounded-2xl object-cover border border-[#D4AF37]/45 shrink-0"
                            />
                          ) : (
                            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-[#D4AF37]/30 bg-[#050A14] text-[#F4D576]">
                              <Sparkles className="h-6 w-6" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-xs text-slate-400">Player on the Block</p>
                            <p className="mt-0.5 font-display text-2xl font-bold text-white truncate">
                              {currentAuctionPlayer?.fullName ?? 'Selecting next player'}
                            </p>
                            {currentAuctionPlayer && (
                              <p className="mt-1 text-xs text-slate-300">
                                {formatRoleLabel(currentAuctionPlayer.role)} ·{' '}
                                {currentAuctionPlayer.nationality} · Base{' '}
                                {formatCurrency(currentAuctionPlayer.basePrice, config.currencyCode)}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="md:col-span-4 md:text-right">
                          <p className="text-xs text-slate-400">{t.currentBid}</p>
                          <p className="mt-0.5 text-3xl font-bold text-white">
                            <AnimatedNumber
                              value={auction.currentBidAmount}
                              formatter={(val) => formatCurrency(val, config.currencyCode)}
                            />
                          </p>
                          <p className="mt-1 text-xs font-medium text-[#F4D576]">
                            {highestBidFranchise
                              ? `Held by ${highestBidFranchise.name}`
                              : 'Awaiting opening bid'}
                          </p>
                        </div>
                      </motion.div>
                    </AnimatePresence>
                  )}
                </GlassPanel>

                {activeDraftRound && (
                  <GlassPanel accent="obsidian" className="p-5 text-xs space-y-2">
                    <p className="font-semibold text-[#F4D576]">
                      Live Draft Round #{activeDraftRound.roundNumber} Order
                    </p>
                    <p className="text-slate-200 leading-relaxed">
                      {activeDraftRound.franchiseOrder
                        .map((id, idx) =>
                          `${idx === activeDraftRound.currentTurnIndex ? '▶ ' : ''}${
                            franchiseMap.get(id)?.shortCode ?? id
                          }`
                        )
                        .join(' → ')}
                    </p>
                  </GlassPanel>
                )}

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <GlassPanel accent="obsidian" className="p-5 space-y-4">
                    <h3 className="font-display text-base font-semibold text-white">
                      Franchise Purse Readiness
                    </h3>
                    {purseChartItems.length === 0 ? (
                      <p className="text-xs text-slate-400">No franchises registered.</p>
                    ) : (
                      <PurseAllocationChart
                        items={purseChartItems}
                        formatVal={(val) => formatCurrency(val, config.currencyCode)}
                      />
                    )}
                  </GlassPanel>

                  <GlassPanel accent="obsidian" className="p-5 space-y-3">
                    <h3 className="font-display text-base font-semibold text-white">
                      Recent Live Bids ({bids.length})
                    </h3>
                    {bids.length === 0 ? (
                      <p className="text-xs text-slate-400">No bids placed yet.</p>
                    ) : (
                      <div className="max-h-64 space-y-1.5 overflow-y-auto text-xs pr-1">
                        {bids.slice(0, 15).map((b) => (
                          <div
                            key={b.id}
                            className="flex items-center justify-between rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2"
                          >
                            <span className="text-white truncate pr-3">
                              <strong className="text-[#F4D576]">
                                {franchiseMap.get(b.franchiseId)?.shortCode ?? b.franchiseId}
                              </strong>{' '}
                              · {playerMap.get(b.playerId)?.fullName ?? b.playerId}
                            </span>
                            <span className="font-mono-tabular font-semibold text-white shrink-0">
                              {formatCurrency(b.amount, config.currencyCode)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </GlassPanel>
                </div>
              </div>
            )}

            {/* FIXTURES */}
            {activeTab === 'fixtures' && (
              <div>
                {upcomingFixtures.length === 0 ? (
                  <EmptyState
                    icon={<Calendar className="h-5 w-5" />}
                    title="No Upcoming Fixtures Scheduled"
                    description={`Fixtures for ${activeTournament.name} have not been published yet.`}
                  />
                ) : (
                  <GlassPanel accent="obsidian" className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-white/10 text-xs text-slate-400">
                        <tr>
                          <th className="px-5 py-3.5 font-medium">Match</th>
                          <th className="px-5 py-3.5 font-medium">Stage</th>
                          <th className="px-5 py-3.5 font-medium">Teams</th>
                          <th className="px-5 py-3.5 font-medium">Venue</th>
                          <th className="px-5 py-3.5 font-medium text-right">Scheduled</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {upcomingFixtures.map((match) => (
                          <tr key={match.id} className="hover:bg-white/[0.03] transition">
                            <td className="px-5 py-3.5 font-mono-tabular text-slate-200">
                              #{match.matchNumber}
                            </td>
                            <td className="px-5 py-3.5 text-slate-300 capitalize">
                              {formatRoleLabel(match.stage)}
                            </td>
                            <td className="px-5 py-3.5 font-medium text-white">
                              {franchiseMap.get(match.homeFranchiseId)?.name ??
                                match.homeFranchiseId}{' '}
                              <span className="text-slate-400">vs</span>{' '}
                              {franchiseMap.get(match.awayFranchiseId)?.name ??
                                match.awayFranchiseId}
                            </td>
                            <td className="px-5 py-3.5 text-slate-300">{match.venue}</td>
                            <td className="px-5 py-3.5 text-right font-mono-tabular text-xs text-slate-300">
                              {match.scheduledAt}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </GlassPanel>
                )}
              </div>
            )}

            {/* RESULTS */}
            {activeTab === 'results' && (
              <div>
                {completedResults.length === 0 ? (
                  <EmptyState
                    icon={<Trophy className="h-5 w-5" />}
                    title="No Match Results Recorded"
                    description={`Completed match summaries for ${activeTournament.name} will appear here.`}
                  />
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {completedResults.map((match) => (
                      <GlassPanel key={match.id} accent="obsidian" className="p-5 space-y-2.5">
                        <div className="flex items-center justify-between text-xs text-slate-400">
                          <span>
                            Match #{match.matchNumber} · {formatRoleLabel(match.stage)}
                          </span>
                          <span>{match.venue}</span>
                        </div>
                        <p className="font-display text-lg font-bold text-white">
                          {franchiseMap.get(match.homeFranchiseId)?.name ?? match.homeFranchiseId}{' '}
                          vs{' '}
                          {franchiseMap.get(match.awayFranchiseId)?.name ?? match.awayFranchiseId}
                        </p>
                        <p className="text-sm font-medium text-[#F4D576]">
                          {match.resultSummary ?? 'Result confirmed'}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setInspectedMatchId(match.id);
                            setActiveTab('live');
                          }}
                          className="min-h-[36px] text-xs font-semibold text-slate-200 hover:text-[#F4D576] underline"
                        >
                          Inspect Full Scorecard &amp; Charts →
                        </button>
                      </GlassPanel>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* POINTS TABLE & NRR */}
            {activeTab === 'points' && (
              <div className="space-y-4">
                {sortedStandings.length === 0 ? (
                  <EmptyState
                    icon={<Trophy className="h-5 w-5" />}
                    title="Points Table Empty"
                    description="League standings and Net Run Rate (NRR) are computed automatically once matches conclude."
                  />
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-slate-400">
                        {activeTournament.format === 'Test'
                          ? `Top ${config.playoffQualifiers} qualify · Standard Test Points: Win 12 · Tie 6 · Draw 4 · Loss 0`
                          : `Top ${config.playoffQualifiers} qualify for Playoffs · Tie-break: Points → Wins → NRR`}
                      </p>
                      <button
                        type="button"
                        onClick={exportPublicPointsCsv}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-3.5 text-xs font-semibold text-[#F4D576] hover:bg-[#D4AF37]/25"
                      >
                        <Download className="h-3.5 w-3.5" /> {t.exportCsv}
                      </button>
                    </div>
                    <GlassPanel accent="obsidian" className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-white/10 text-xs text-slate-400">
                          <tr>
                            <th className="px-5 py-3.5 font-medium">Pos</th>
                            <th className="px-5 py-3.5 font-medium">Franchise</th>
                            <th className="px-5 py-3.5 font-medium text-right">{t.matchesPlayed}</th>
                            <th className="px-5 py-3.5 font-medium text-right">{t.won}</th>
                            <th className="px-5 py-3.5 font-medium text-right">{t.lost}</th>
                            {activeTournament.format === 'Test' && (
                              <th className="px-5 py-3.5 font-medium text-right">D</th>
                            )}
                            <th className="px-5 py-3.5 font-medium text-right">{t.tiedNr}</th>
                            <th className="px-5 py-3.5 font-medium text-right">{t.netRunRate}</th>
                            <th className="px-5 py-3.5 font-medium text-right">{t.points}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {sortedStandings.map((row, idx) => {
                            const qualifies = idx < config.playoffQualifiers;
                            const team = franchiseMap.get(row.franchiseId);
                            return (
                              <tr
                                key={row.franchiseId}
                                className={`hover:bg-white/[0.03] ${
                                  qualifies ? 'bg-[#D4AF37]/[0.05]' : ''
                                }`}
                              >
                                <td className="px-5 py-3.5 font-mono-tabular text-slate-300">
                                  {idx + 1} {qualifies ? <span className="text-[#F4D576]">★</span> : ''}
                                </td>
                                <td className="px-5 py-3.5 font-semibold text-white">
                                  <div className="flex items-center gap-2.5">
                                    <span
                                      className="h-3 w-3 rounded-sm shrink-0"
                                      style={{ backgroundColor: team?.primaryColor ?? '#D4AF37' }}
                                    />
                                    <span>{team?.name ?? row.franchiseId}</span>
                                  </div>
                                </td>
                                <td className="px-5 py-3.5 text-right font-mono-tabular">
                                  {row.played}
                                </td>
                                <td className="px-5 py-3.5 text-right font-mono-tabular">
                                  {row.won}
                                </td>
                                <td className="px-5 py-3.5 text-right font-mono-tabular">
                                  {row.lost}
                                </td>
                                {activeTournament.format === 'Test' && (
                                  <td className="px-5 py-3.5 text-right font-mono-tabular">
                                    {row.draws ?? 0}
                                  </td>
                                )}
                                <td className="px-5 py-3.5 text-right font-mono-tabular">
                                  {row.tied + row.noResult}
                                </td>
                                <td className="px-5 py-3.5 text-right font-mono-tabular">
                                  {row.netRunRate >= 0
                                    ? `+${row.netRunRate.toFixed(3)}`
                                    : row.netRunRate.toFixed(3)}
                                </td>
                                <td className="px-5 py-3.5 text-right font-mono-tabular font-bold text-[#F4D576]">
                                  {row.points}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </GlassPanel>
                  </>
                )}
              </div>
            )}

            {/* PUBLIC FRANCHISES / INDEPENDENT SQUADS (ZERO PII) */}
            {activeTab === 'squads' && (
              <div>
                {effectiveFranchises.length === 0 ? (
                  <EmptyState
                    icon={<Shield className="h-5 w-5" />}
                    title={isStandaloneMode ? 'No Independent Teams' : 'No Franchises Published'}
                    description={
                      isStandaloneMode
                        ? 'Independent teams for standalone matches will appear here once created.'
                        : 'Franchise rosters will appear here once registered.'
                    }
                  />
                ) : (
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    {effectiveFranchises.map((f) => {
                      const roster = effectivePlayers.filter((p) => p.soldToFranchiseId === f.id);
                      return (
                        <GlassPanel key={f.id} accent="obsidian" className="p-5 space-y-3.5">
                          <div className="flex items-center justify-between border-b border-white/10 pb-3">
                            <div className="flex items-center gap-3">
                              <span
                                className="h-9 w-9 rounded-xl border border-white/20 shrink-0 shadow-inner"
                                style={{ backgroundColor: f.primaryColor }}
                              />
                              <div>
                                <h3 className="font-display text-base font-bold text-white">
                                  {f.name} ({f.shortCode})
                                </h3>
                                <p className="text-xs text-slate-400">
                                  {f.city} · {roster.length}
                                  {!isStandaloneMode ? ` / ${f.maxSquadSize}` : ''} players
                                </p>
                              </div>
                            </div>
                            {!isStandaloneMode && (
                              <span className="font-mono-tabular text-xs font-semibold text-[#F4D576]">
                                {formatCurrency(f.purseRemaining, config.currencyCode)} left
                              </span>
                            )}
                          </div>
                          {roster.length === 0 ? (
                            <p className="text-xs text-slate-400">No players assigned yet.</p>
                          ) : (
                            <div className="space-y-1.5 text-xs">
                              {roster.map((p) => (
                                <div
                                  key={p.id}
                                  className="flex items-center justify-between rounded-lg bg-white/[0.02] px-3 py-2"
                                >
                                  <span className="text-white font-medium">{p.fullName}</span>
                                  <span className="text-slate-300 font-mono-tabular">
                                    {formatRoleLabel(p.role)}
                                    {!isStandaloneMode && (
                                      <>
                                        {' '}
                                        ·{' '}
                                        <span className="text-[#F4D576]">
                                          {formatCurrency(p.soldPrice ?? p.basePrice, config.currencyCode)}
                                        </span>
                                      </>
                                    )}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </GlassPanel>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* PLAYER STATS, AWARDS & SEPARATE SUPER OVER STATS */}
            {activeTab === 'stats' && (
              <div className="space-y-6">
                {playerStats.length === 0 ? (
                  <EmptyState
                    icon={<Award className="h-5 w-5" />}
                    title="Player Statistics Pending Matches"
                    description="Tournament batting, bowling, fielding, MVP, and Super Over statistics populate automatically after scored matches."
                  />
                ) : (
                  <>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={exportPublicStatsCsv}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-3.5 text-xs font-semibold text-[#F4D576] hover:bg-[#D4AF37]/25"
                      >
                        <Download className="h-3.5 w-3.5" /> {t.exportCsv}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                      <GlassPanel accent="gold" className="p-5 flex items-center gap-4">
                        <img
                          src={trophyCrestImg}
                          alt="Tournament MVP Crest"
                          className="h-14 w-14 rounded-xl object-cover border border-[#D4AF37]/40 shrink-0"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#F4D576]">{t.mvpLeaderboard}</p>
                          <p className="mt-0.5 font-display text-lg font-bold text-white truncate">
                            {sortedStats[0]
                              ? playerNames.get(sortedStats[0].playerId) ?? '—'
                              : '—'}
                          </p>
                          <p className="mt-0.5 font-mono-tabular text-xs text-slate-300">
                            {sortedStats[0]?.mvpPoints ?? 0} MVP Pts
                          </p>
                        </div>
                      </GlassPanel>
                      <GlassPanel accent="obsidian" className="p-5">
                        <p className="text-xs text-slate-400">Golden Bat (Most Runs)</p>
                        <p className="mt-1 font-display text-lg font-bold text-white truncate">
                          {topScorers[0] ? playerNames.get(topScorers[0].playerId) ?? '—' : '—'}
                        </p>
                        <p className="mt-1 font-mono-tabular text-xs text-[#F4D576]">
                          {topScorers[0]?.runs ?? 0} Runs (SR {topScorers[0]?.strikeRate ?? 0})
                        </p>
                      </GlassPanel>
                      <GlassPanel accent="obsidian" className="p-5">
                        <p className="text-xs text-slate-400">Golden Ball (Most Wickets)</p>
                        <p className="mt-1 font-display text-lg font-bold text-white truncate">
                          {topBowlers[0] ? playerNames.get(topBowlers[0].playerId) ?? '—' : '—'}
                        </p>
                        <p className="mt-1 font-mono-tabular text-xs text-[#F4D576]">
                          {topBowlers[0]?.wickets ?? 0} Wickets (Econ{' '}
                          {topBowlers[0]?.economyRate ?? 0})
                        </p>
                      </GlassPanel>
                    </div>

                    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                      <GlassPanel accent="obsidian" className="p-5">
                        <HorizontalLeaderboardBars
                          title="Top Run Scorers"
                          rows={topScorers.slice(0, 6).map((s) => ({
                            label: playerNames.get(s.playerId) ?? s.playerId,
                            sublabel: `SR ${s.strikeRate}`,
                            value: s.runs,
                            unit: 'runs',
                          }))}
                        />
                      </GlassPanel>
                      <GlassPanel accent="obsidian" className="p-5">
                        <HorizontalLeaderboardBars
                          title="Top Wicket Takers"
                          barColor="#38BDF8"
                          rows={topBowlers.slice(0, 6).map((s) => ({
                            label: playerNames.get(s.playerId) ?? s.playerId,
                            sublabel: `Econ ${s.economyRate}`,
                            value: s.wickets,
                            unit: 'wkts',
                          }))}
                        />
                      </GlassPanel>
                    </div>

                    <GlassPanel accent="obsidian" className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-white/10 text-slate-400">
                          <tr>
                            <th className="px-4 py-3">Player</th>
                            <th className="px-4 py-3 text-right">Mat</th>
                            <th className="px-4 py-3 text-right">{t.runs}</th>
                            <th className="px-4 py-3 text-right">{t.battingAverage}</th>
                            <th className="px-4 py-3 text-right">{t.strikeRate}</th>
                            <th className="px-4 py-3 text-right">{t.highestScore}</th>
                            <th className="px-4 py-3 text-right">{t.wickets}</th>
                            <th className="px-4 py-3 text-right">{t.economyRate}</th>
                            <th className="px-4 py-3 text-right">{t.bestBowling}</th>
                            <th className="px-4 py-3 text-right">SO Runs/Wkts</th>
                            <th className="px-4 py-3 text-right">MVP</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {sortedStats.slice(0, 30).map((st) => (
                            <tr key={st.playerId} className="hover:bg-white/[0.03]">
                              <td className="px-4 py-2.5 font-medium text-white">
                                {playerNames.get(st.playerId) ?? st.playerId}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular">
                                {st.matches}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-white">
                                {st.runs}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular">
                                {st.battingAverage}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular">
                                {st.strikeRate}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular">
                                {st.highestScoreDisplay}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-white">
                                {st.wickets}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular">
                                {st.economyRate}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular">
                                {st.bestBowlingDisplay}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular text-slate-300">
                                {st.superOver.runs}/{st.superOver.wickets}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono-tabular font-bold text-[#F4D576]">
                                {st.mvpPoints}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </GlassPanel>
                  </>
                )}
              </div>
            )}

            {/* ANNOUNCEMENTS */}
            {activeTab === 'announcements' && (
              <div>
                {announcements.length === 0 ? (
                  <EmptyState
                    icon={<Bell className="h-5 w-5" />}
                    title="No Official Announcements"
                    description="Tournament schedule bulletins and auction updates will appear here."
                  />
                ) : (
                  <div className="space-y-3">
                    {announcements.map((a) => (
                      <GlassPanel
                        key={a.id}
                        accent={a.priority === 'important' ? 'gold' : 'obsidian'}
                        className="p-5"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold uppercase text-[#F4D576]">
                            {a.priority}
                          </span>
                          <span className="text-slate-400">
                            {new Date(a.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <h3 className="mt-1 font-display text-base font-bold text-white">
                          {a.title}
                        </h3>
                        <p className="mt-1 text-sm text-slate-200">{a.message}</p>
                      </GlassPanel>
                    ))}
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
};
