/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  CheckCircle2,
  ClipboardList,
  Flag,
  Flame,
  Lock,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  UploadCloud,
  UserPlus,
  X,
} from 'lucide-react';
import stadiumHeroImg from '../assets/images/stadium_broadcast_hero_1796154148377.jpg';
import {
  AnimatedNumber,
  AutoSaveStatusBadge,
  DashboardSkeleton,
  EmptyState,
  ErrorBanner,
  GlassPanel,
  RoleHeroBanner,
  formatRoleLabel,
} from '../components/ui/BroadcastPrimitives';
import { ManhattanOverChart, type OverChartPoint } from '../components/ui/PremiumCharts';
import { useAuth } from '../contexts/AuthContext';
import {
  ALL_DISMISSAL_TYPES,
  computeInningsStateFromBalls,
  createBallEventDraft,
  evaluateRegulationMatchResult,
  evaluateTestMatchOutcome,
  formatOversFromBalls,
  isDismissalAllowedForExtra,
} from '../domain/cricketEngine';
import {
  DEFAULT_TOURNAMENT_CONFIG,
  STANDALONE_TOURNAMENT_ID,
  getMatchPlayingTeamSize,
  normalizeTournamentConfig,
} from '../domain/tournamentConfig';
import { useConnectionStatus } from '../hooks/useConnectionStatus';
import { TRANSLATIONS } from '../i18n/translations';
import { isFirebaseConfigured } from '../lib/firebase';
import {
  clearLocalFormDraft,
  clearOfflineScoringDraft,
  createOperationId,
  loadLocalFormDraft,
  loadOfflineScoringDraft,
  saveLocalFormDraft,
  saveOfflineScoringDraft,
  type OfflineScoringDraft,
} from '../services/offlineRecovery';
import {
  addPlayerToIndependentTeam,
  createIndependentTeam,
  declareTestInnings,
  finalizeMatchAndStandings,
  finalizeSuperOverWithResult,
  recordBallAndSyncInnings,
  startMatchInnings,
  startSuperOverChaseInnings,
  startSuperOverRound,
  subscribeCollection,
  subscribeIndependentTeams,
  subscribeStandaloneMatches,
  subscribeValue,
  toggleMatchScorecardLock,
  undoLastBallWithAudit,
  updateIndependentTeamPlayersBatch,
  updateMatchDetails,
} from '../services/rtdb';
import type {
  BallEvent,
  DismissalType,
  ExtraType,
  Franchise,
  IndependentTeam,
  IndependentTeamPlayer,
  Innings,
  Match,
  Player,
  SquadEntry,
  SuperOverRecord,
  Tournament,
} from '../types/pitchpro';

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

function mapIndependentPlayerToPlayer(
  p: IndependentTeamPlayer,
  teamId: string
): Player {
  return {
    id: p.id,
    tournamentId: STANDALONE_TOURNAMENT_ID,
    playerCode: `IND-${p.id.slice(-4).toUpperCase()}`,
    fullName: p.fullName,
    role: p.role,
    battingStyle: p.battingStyle,
    bowlingStyle: p.bowlingStyle,
    nationality: 'Local',
    isOverseas: false,
    basePrice: 0,
    marqueeSet: 'Standalone',
    auctionRound: 1,
    auctionStatus: 'sold',
    registrationStatus: 'approved',
    soldToFranchiseId: teamId,
    soldPrice: 0,
    stats: {
      matches: 0,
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
      economy: 0,
      highestScore: '0',
      bestBowling: '0/0',
    },
    createdAt: 0,
    updatedAt: 0,
  };
}

export const ScorerDashboardPage: React.FC = () => {
  const { profile, language } = useAuth();
  const { isOnline, rtdbConnected } = useConnectionStatus();
  const [searchParams] = useSearchParams();
  const t = TRANSLATIONS[language];

  const paramScope = searchParams.get('scope');
  const paramMatchId = searchParams.get('matchId');
  const paramTournamentId = searchParams.get('tournamentId');

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [standaloneMatches, setStandaloneMatches] = useState<Match[]>([]);
  const [independentTeams, setIndependentTeams] = useState<IndependentTeam[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState<string>(() =>
    paramScope === 'standalone'
      ? STANDALONE_TOURNAMENT_ID
      : paramTournamentId || ''
  );
  const [matches, setMatches] = useState<Match[]>([]);
  const [franchises, setFranchises] = useState<Franchise[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [squadsByFranchise, setSquadsByFranchise] = useState<
    Record<string, Record<string, SquadEntry>>
  >({});
  const [rawInningsByMatch, setRawInningsByMatch] = useState<
    Record<string, Record<string, Innings>>
  >({});
  const [rawBallsByMatch, setRawBallsByMatch] = useState<
    Record<string, Record<string, BallEvent>>
  >({});
  const [superOversMap, setSuperOversMap] = useState<Record<string, SuperOverRecord>>({});
  const [selectedMatchId, setSelectedMatchId] = useState<string>(paramMatchId || '');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const deliveryInFlightRef = useRef(false);

  // Toss & Opener Setup State
  const [tossWinnerId, setTossWinnerId] = useState('');
  const [tossDecision, setTossDecision] = useState<'bat' | 'bowl'>('bat');
  const [openStrikerId, setOpenStrikerId] = useState('');
  const [openNonStrikerId, setOpenNonStrikerId] = useState('');
  const [openBowlerId, setOpenBowlerId] = useState('');

  // Test Match Follow-On & Session Controls
  const [enforceFollowOnChoice, setEnforceFollowOnChoice] = useState(false);
  const [testSessionName, setTestSessionName] = useState<'Morning' | 'Afternoon' | 'Evening'>(
    'Morning'
  );

  // Quick Roster Add for Standalone Matches
  const [quickPlayerTeamSide, setQuickPlayerTeamSide] = useState<'home' | 'away'>('home');
  const [quickPlayerName, setQuickPlayerName] = useState('');

  // Live Pad Selection State
  const [activeInningsId, setActiveInningsId] = useState('');
  const [strikerId, setStrikerId] = useState('');
  const [nonStrikerId, setNonStrikerId] = useState('');
  const [bowlerId, setBowlerId] = useState('');
  const [extraType, setExtraType] = useState<ExtraType>(null);
  const [extraRunsInput, setExtraRunsInput] = useState<number>(1);
  const [isWicket, setIsWicket] = useState(false);
  const [dismissalType, setDismissalType] = useState<DismissalType>('bowled');
  const [dismissedPlayerId, setDismissedPlayerId] = useState('');
  const [fielderPlayerId, setFielderPlayerId] = useState('');
  const [customCommentary, setCustomCommentary] = useState('');
  const [undoReason, setUndoReason] = useState('Scoring correction');
  const [playerOfMatchId, setPlayerOfMatchId] = useState('');

  // Offline Draft Recovery State
  const [offlineDraft, setOfflineDraft] = useState<OfflineScoringDraft | null>(null);

  const isChiefScorer =
    profile?.role === 'admin' || profile?.scorerTier === 'chief_scorer';
  const canSyncRemote = isOnline && (!isFirebaseConfigured || rtdbConnected);
  const isStandaloneScope = selectedTournamentId === STANDALONE_TOURNAMENT_ID;

  // Sync URL search params when navigating from MatchesHub or Admin Fixtures
  useEffect(() => {
    if (paramScope === 'standalone') {
      setSelectedTournamentId(STANDALONE_TOURNAMENT_ID);
      if (paramMatchId) setSelectedMatchId(paramMatchId);
    } else if (paramTournamentId) {
      setSelectedTournamentId(paramTournamentId);
      if (paramMatchId) setSelectedMatchId(paramMatchId);
    }
  }, [paramScope, paramTournamentId, paramMatchId]);

  useEffect(() => {
    const unsubTournaments = subscribeCollection<Tournament>(
      'tournaments',
      (list) => {
        const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
        setTournaments(sorted);
        setSelectedTournamentId((prev) => {
          if (prev) return prev;
          if (paramScope === 'standalone') return STANDALONE_TOURNAMENT_ID;
          if (paramTournamentId) return paramTournamentId;
          if (sorted.length > 0) {
            const assigned = sorted.find((tr) => profile?.assignedTournamentIds?.[tr.id]);
            return (assigned ?? sorted[0]).id;
          }
          return STANDALONE_TOURNAMENT_ID;
        });
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );

    const unsubStandalone = subscribeStandaloneMatches((list) => {
      setStandaloneMatches(list);
      setLoading(false);
    }, (err) => setError(err.message));

    const unsubTeams = subscribeIndependentTeams(setIndependentTeams, (err) =>
      setError(err.message)
    );

    return () => {
      unsubTournaments();
      unsubStandalone();
      unsubTeams();
    };
  }, [profile?.assignedTournamentIds, paramScope, paramTournamentId]);

  // Subscribe to tournament-scoped data when not in standalone scope
  useEffect(() => {
    if (!selectedTournamentId || selectedTournamentId === STANDALONE_TOURNAMENT_ID) {
      return;
    }
    const onSubError = (err: Error) => setError(err.message);
    const subs = [
      subscribeCollection<Match>(`matches/${selectedTournamentId}`, setMatches, onSubError),
      subscribeCollection<Franchise>(`franchises/${selectedTournamentId}`, setFranchises, onSubError),
      subscribeCollection<Player>(`players/${selectedTournamentId}`, setPlayers, onSubError),
      subscribeValue<Record<string, Record<string, SquadEntry>>>(
        `squads/${selectedTournamentId}`,
        (v) => setSquadsByFranchise(v ?? {}),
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
    ];
    return () => subs.forEach((u) => u());
  }, [selectedTournamentId]);

  // Subscribe to standalone innings & ball events for the selected standalone match
  useEffect(() => {
    if (!isStandaloneScope || !selectedMatchId) {
      return;
    }
    const onSubError = (err: Error) => setError(err.message);
    const unsubInn = subscribeValue<Record<string, Innings>>(
      `standaloneInnings/${selectedMatchId}`,
      (v) => setRawInningsByMatch((prev) => ({ ...prev, [selectedMatchId]: v ?? {} })),
      onSubError
    );
    const unsubBalls = subscribeValue<Record<string, BallEvent>>(
      `standaloneBallEvents/${selectedMatchId}`,
      (v) => setRawBallsByMatch((prev) => ({ ...prev, [selectedMatchId]: v ?? {} })),
      onSubError
    );
    return () => {
      unsubInn();
      unsubBalls();
    };
  }, [isStandaloneScope, selectedMatchId]);

  // Restore offline scoring draft + local toss/opener draft + subscribe superOvers
  useEffect(() => {
    if (!selectedTournamentId || !selectedMatchId) {
      setSuperOversMap({});
      setOfflineDraft(null);
      return;
    }
    setOfflineDraft(loadOfflineScoringDraft(selectedTournamentId, selectedMatchId));
    const openerDraft = loadLocalFormDraft<{
      tossWinnerId: string;
      tossDecision: 'bat' | 'bowl';
      openStrikerId: string;
      openNonStrikerId: string;
      openBowlerId: string;
    }>(`scorer_openers_${selectedTournamentId}_${selectedMatchId}`);
    if (openerDraft?.data) {
      setTossWinnerId(openerDraft.data.tossWinnerId || '');
      setTossDecision(openerDraft.data.tossDecision || 'bat');
      setOpenStrikerId(openerDraft.data.openStrikerId || '');
      setOpenNonStrikerId(openerDraft.data.openNonStrikerId || '');
      setOpenBowlerId(openerDraft.data.openBowlerId || '');
    } else {
      setTossWinnerId('');
      setOpenStrikerId('');
      setOpenNonStrikerId('');
      setOpenBowlerId('');
    }

    const soPath = isStandaloneScope
      ? `standaloneSuperOvers/${selectedMatchId}`
      : `superOvers/${selectedTournamentId}/${selectedMatchId}`;
    const unsub = subscribeValue<Record<string, SuperOverRecord>>(
      soPath,
      (v) => setSuperOversMap(v ?? {}),
      (err) => setError(err.message)
    );
    return () => unsub();
  }, [selectedTournamentId, selectedMatchId, isStandaloneScope]);

  // Auto-persist toss & opener draft locally so refresh never clears selected openers
  useEffect(() => {
    if (!selectedTournamentId || !selectedMatchId) return;
    if (!tossWinnerId && !openStrikerId && !openNonStrikerId && !openBowlerId) return;
    saveLocalFormDraft(
      `scorer_openers_${selectedTournamentId}_${selectedMatchId}`,
      {
        tossWinnerId,
        tossDecision,
        openStrikerId,
        openNonStrikerId,
        openBowlerId,
      },
      null,
      true
    );
  }, [
    selectedTournamentId,
    selectedMatchId,
    tossWinnerId,
    tossDecision,
    openStrikerId,
    openNonStrikerId,
    openBowlerId,
  ]);

  const activeMatchesSource = isStandaloneScope ? standaloneMatches : matches;

  const assignedMatches = useMemo(() => {
    if (!profile) return [];
    const sorted = [...activeMatchesSource].sort((a, b) => a.matchNumber - b.matchNumber);
    if (profile.role === 'admin') return sorted;
    if (profile.scorerTier === 'chief_scorer') {
      const assigned = sorted.filter(
        (m) => m.chiefScorerUid === profile.uid || m.assignedScorerUids?.[profile.uid]
      );
      return assigned.length > 0 ? assigned : sorted;
    }
    return sorted.filter(
      (m) => m.assignedScorerUids?.[profile.uid] || m.chiefScorerUid === profile.uid
    );
  }, [activeMatchesSource, profile]);

  useEffect(() => {
    if (assignedMatches.length > 0 && !assignedMatches.some((m) => m.id === selectedMatchId)) {
      if (paramMatchId && assignedMatches.some((m) => m.id === paramMatchId)) {
        setSelectedMatchId(paramMatchId);
      } else {
        setSelectedMatchId(assignedMatches[0].id);
      }
    }
  }, [assignedMatches, selectedMatchId, paramMatchId]);

  const selectedMatch = useMemo(
    () => assignedMatches.find((m) => m.id === selectedMatchId) ?? null,
    [assignedMatches, selectedMatchId]
  );

  // Build effective Tournament object (real tournament or synthesized standalone wrapper)
  const activeTournament: Tournament | null = useMemo(() => {
    if (!isStandaloneScope) {
      return tournaments.find((item) => item.id === selectedTournamentId) ?? null;
    }
    const overs = selectedMatch?.oversPerInnings ?? 20;
    const teamSize = selectedMatch?.playingTeamSize ?? 11;
    return {
      id: STANDALONE_TOURNAMENT_ID,
      seasonId: 'standalone',
      name: 'Standalone Match Arena',
      shortName: 'MATCH',
      format: selectedMatch?.matchType === 'test' ? 'Test' : 'Custom',
      venueCity: selectedMatch?.venue ?? 'Ground',
      status: 'live',
      isPublished: true,
      createdBy: profile?.uid ?? 'system',
      createdAt: selectedMatch?.createdAt ?? 0,
      updatedAt: selectedMatch?.updatedAt ?? 0,
      config: normalizeTournamentConfig({
        ...DEFAULT_TOURNAMENT_CONFIG,
        oversPerInnings: overs,
        playingXI: teamSize,
        maxOversPerBowler:
          selectedMatch?.matchType === 'test' ? 999 : selectedMatch?.maxOversPerBowler ?? Math.max(1, Math.ceil(overs / 5)),
        testConfig: selectedMatch?.testConfig ?? null,
      }),
    };
  }, [isStandaloneScope, tournaments, selectedTournamentId, selectedMatch, profile?.uid]);

  const config = useMemo(
    () => normalizeTournamentConfig(activeTournament?.config),
    [activeTournament]
  );

  const effectiveTeamSize = useMemo(
    () => getMatchPlayingTeamSize(selectedMatch, config),
    [selectedMatch, config]
  );

  const independentTeamMap = useMemo(
    () => new Map(independentTeams.map((t) => [t.id, t])),
    [independentTeams]
  );

  // Unified franchise/team lookup across both tournament franchises and independent teams
  const franchiseMap = useMemo(() => {
    const map = new Map<string, Franchise>();
    for (const f of franchises) {
      map.set(f.id, f);
    }
    for (const it of independentTeams) {
      map.set(it.id, {
        id: it.id,
        tournamentId: STANDALONE_TOURNAMENT_ID,
        name: it.name,
        shortCode: it.shortCode,
        city: it.city,
        primaryColor: it.primaryColor,
        secondaryColor: it.secondaryColor,
        purseTotal: 0,
        purseRemaining: 0,
        retainedCount: 0,
        maxSquadSize: 15,
        status: 'active',
        createdAt: it.createdAt,
        updatedAt: it.updatedAt,
      });
    }
    if (selectedMatch) {
      if (!map.has(selectedMatch.homeFranchiseId)) {
        map.set(selectedMatch.homeFranchiseId, {
          id: selectedMatch.homeFranchiseId,
          tournamentId: selectedMatch.tournamentId,
          name: selectedMatch.homeTeamName ?? selectedMatch.homeFranchiseId,
          shortCode: selectedMatch.homeTeamShortCode ?? 'HOME',
          city: selectedMatch.venue,
          primaryColor: '#D4AF37',
          secondaryColor: '#0B162C',
          purseTotal: 0,
          purseRemaining: 0,
          retainedCount: 0,
          maxSquadSize: 15,
          status: 'active',
          createdAt: 0,
          updatedAt: 0,
        });
      }
      if (!map.has(selectedMatch.awayFranchiseId)) {
        map.set(selectedMatch.awayFranchiseId, {
          id: selectedMatch.awayFranchiseId,
          tournamentId: selectedMatch.tournamentId,
          name: selectedMatch.awayTeamName ?? selectedMatch.awayFranchiseId,
          shortCode: selectedMatch.awayTeamShortCode ?? 'AWAY',
          city: selectedMatch.venue,
          primaryColor: '#38BDF8',
          secondaryColor: '#0B162C',
          purseTotal: 0,
          purseRemaining: 0,
          retainedCount: 0,
          maxSquadSize: 15,
          status: 'active',
          createdAt: 0,
          updatedAt: 0,
        });
      }
    }
    return map;
  }, [franchises, independentTeams, selectedMatch]);

  const effectivePlayers = useMemo(() => {
    if (!isStandaloneScope) return players;
    const list: Player[] = [];
    if (selectedMatch) {
      const hTeam = independentTeamMap.get(selectedMatch.homeFranchiseId);
      const aTeam = independentTeamMap.get(selectedMatch.awayFranchiseId);
      if (hTeam?.players) {
        for (const ip of Object.values(hTeam.players)) {
          list.push(mapIndependentPlayerToPlayer(ip, hTeam.id));
        }
      }
      if (aTeam?.players) {
        for (const ip of Object.values(aTeam.players)) {
          list.push(mapIndependentPlayerToPlayer(ip, aTeam.id));
        }
      }
    }
    return list;
  }, [isStandaloneScope, players, selectedMatch, independentTeamMap]);

  const playerMap = useMemo(
    () => new Map(effectivePlayers.map((p) => [p.id, p])),
    [effectivePlayers]
  );
  const playerNamesMap = useMemo(
    () => new Map(effectivePlayers.map((p) => [p.id, p.fullName])),
    [effectivePlayers]
  );

  const inningsByMatch = useMemo(() => {
    const out: Record<string, Innings[]> = {};
    for (const [mId, map] of Object.entries(rawInningsByMatch)) {
      out[mId] = Object.values(map ?? {});
    }
    return out;
  }, [rawInningsByMatch]);

  const ballsByMatch = useMemo(() => {
    const out: Record<string, BallEvent[]> = {};
    for (const [mId, map] of Object.entries(rawBallsByMatch)) {
      out[mId] = Object.values(map ?? {});
    }
    return out;
  }, [rawBallsByMatch]);

  const matchInnings = useMemo(() => {
    if (!selectedMatch) return [];
    return (inningsByMatch[selectedMatch.id] ?? []).sort((a, b) => {
      if (a.isSuperOver !== b.isSuperOver) return a.isSuperOver ? 1 : -1;
      return (a.superOverNumber ?? 0) - (b.superOverNumber ?? 0) || a.inningsNumber - b.inningsNumber;
    });
  }, [selectedMatch, inningsByMatch]);

  useEffect(() => {
    if (matchInnings.length === 0) {
      setActiveInningsId('');
      return;
    }
    const incomplete = [...matchInnings].reverse().find((i) => !i.isCompleted);
    const preferred = incomplete ?? matchInnings[matchInnings.length - 1];
    if (!matchInnings.some((i) => i.id === activeInningsId) || activeInningsId !== preferred.id) {
      setActiveInningsId(preferred.id);
    }
  }, [matchInnings, activeInningsId]);

  const currentInnings = useMemo(
    () => matchInnings.find((i) => i.id === activeInningsId) ?? null,
    [matchInnings, activeInningsId]
  );

  const currentInningsBalls = useMemo(() => {
    if (!selectedMatch || !currentInnings) return [];
    const synced = (ballsByMatch[selectedMatch.id] ?? []).filter(
      (b) => b.inningsId === currentInnings.id
    );
    const localExtra =
      offlineDraft && offlineDraft.inningsId === currentInnings.id
        ? offlineDraft.queuedBalls
        : [];
    return [...synced, ...localExtra].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  }, [selectedMatch, currentInnings, ballsByMatch, offlineDraft]);

  const overSeries = useMemo(
    () => buildOverSeries(currentInningsBalls),
    [currentInningsBalls]
  );

  const computedSummary = useMemo(() => {
    if (!currentInnings) return null;
    const maxWickets = currentInnings.isSuperOver
      ? 2
      : Math.max(1, effectiveTeamSize - 1);
    return computeInningsStateFromBalls(currentInningsBalls, {
      maxBalls: currentInnings.maxBalls,
      maxWickets,
      targetRuns: currentInnings.targetRuns,
      config,
      initialStrikerId: currentInnings.strikerId,
      initialNonStrikerId: currentInnings.nonStrikerId,
      playerNames: playerNamesMap,
    });
  }, [currentInnings, currentInningsBalls, config, playerNamesMap, effectiveTeamSize]);

  useEffect(() => {
    if (!currentInnings) return;
    setStrikerId(computedSummary?.suggestedStrikerId || currentInnings.strikerId || '');
    setNonStrikerId(computedSummary?.suggestedNonStrikerId || currentInnings.nonStrikerId || '');
    setBowlerId(currentInnings.currentBowlerId || '');
  }, [
    currentInnings?.id,
    currentInnings?.strikerId,
    currentInnings?.nonStrikerId,
    currentInnings?.currentBowlerId,
    computedSummary?.suggestedStrikerId,
    computedSummary?.suggestedNonStrikerId,
  ]);

  const allowedDismissals = useMemo(
    () => ALL_DISMISSAL_TYPES.filter((d) => isDismissalAllowedForExtra(d, extraType)),
    [extraType]
  );

  useEffect(() => {
    if (!allowedDismissals.includes(dismissalType)) {
      setDismissalType(allowedDismissals[0] ?? 'run_out');
    }
  }, [allowedDismissals, dismissalType]);

  const getTeamRoster = (franchiseId: string, playingXI?: string[]): Player[] => {
    if (isStandaloneScope) {
      const team = independentTeamMap.get(franchiseId);
      if (team?.players) {
        return Object.values(team.players).map((ip) =>
          mapIndependentPlayerToPlayer(ip, franchiseId)
        );
      }
      return [];
    }
    if (playingXI && playingXI.length > 0) {
      return playingXI.map((id) => playerMap.get(id)).filter((p): p is Player => Boolean(p));
    }
    const squadIds = new Set(Object.keys(squadsByFranchise[franchiseId] ?? {}));
    const scoped = players.filter(
      (p) => squadIds.has(p.id) || p.soldToFranchiseId === franchiseId
    );
    return scoped.length > 0 ? scoped : players;
  };

  const battingRoster = useMemo(() => {
    if (!selectedMatch || !currentInnings) return [];
    const xi =
      currentInnings.battingFranchiseId === selectedMatch.homeFranchiseId
        ? selectedMatch.homePlayingXI
        : selectedMatch.awayPlayingXI;
    return getTeamRoster(currentInnings.battingFranchiseId, xi);
  }, [selectedMatch, currentInnings, squadsByFranchise, players, playerMap, isStandaloneScope, independentTeamMap]);

  const bowlingRoster = useMemo(() => {
    if (!selectedMatch || !currentInnings) return [];
    const xi =
      currentInnings.bowlingFranchiseId === selectedMatch.homeFranchiseId
        ? selectedMatch.homePlayingXI
        : selectedMatch.awayPlayingXI;
    return getTeamRoster(currentInnings.bowlingFranchiseId, xi);
  }, [selectedMatch, currentInnings, squadsByFranchise, players, playerMap, isStandaloneScope, independentTeamMap]);

  const regInnings = useMemo(
    () => matchInnings.filter((i) => !i.isSuperOver).sort((a, b) => a.inningsNumber - b.inningsNumber),
    [matchInnings]
  );
  const regInnings1 = regInnings.find((i) => i.inningsNumber === 1) ?? null;
  const regInnings2 = regInnings.find((i) => i.inningsNumber === 2) ?? null;

  const teamShortCodesMap = useMemo(() => {
    const m = new Map<string, string>();
    franchiseMap.forEach((f, id) => m.set(id, f.shortCode));
    return m;
  }, [franchiseMap]);

  const testEval = useMemo(() => {
    if (!selectedMatch || selectedMatch.matchType !== 'test') return null;
    return evaluateTestMatchOutcome({
      match: selectedMatch,
      innings: regInnings,
      teamShortCodesById: teamShortCodesMap,
      config,
    });
  }, [selectedMatch, regInnings, teamShortCodesMap, config]);

  const regEval = useMemo(() => {
    if (!selectedMatch || selectedMatch.matchType === 'test') return null;
    return evaluateRegulationMatchResult({
      innings1: regInnings1,
      innings2: regInnings2,
      match: selectedMatch,
      franchisesById: franchiseMap,
      config,
    });
  }, [selectedMatch, regInnings1, regInnings2, franchiseMap, config]);

  const latestSuperOver = useMemo(() => {
    const arr = Object.values(superOversMap).sort((a, b) => a.superOverNumber - b.superOverNumber);
    return arr[arr.length - 1] ?? null;
  }, [superOversMap]);

  const runScorerAction = async (fn: () => Promise<void>, successMessage?: string) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      setLastSyncedAt(Date.now());
      if (successMessage) setNotice(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scoring operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickAddPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !selectedMatch || !quickPlayerName.trim()) return;
    const targetTeamId =
      quickPlayerTeamSide === 'home'
        ? selectedMatch.homeFranchiseId
        : selectedMatch.awayFranchiseId;
    const targetMeta = franchiseMap.get(targetTeamId);

    await runScorerAction(async () => {
      const exists = independentTeamMap.has(targetTeamId);
      if (!exists) {
        await createIndependentTeam(
          targetTeamId,
          {
            id: targetTeamId,
            name: targetMeta?.name ?? targetTeamId,
            shortCode: targetMeta?.shortCode ?? 'TEAM',
            city: selectedMatch.venue,
            primaryColor: targetMeta?.primaryColor ?? '#D4AF37',
            secondaryColor: '#0B162C',
            teamCategory:
              selectedMatch.matchType === 'test'
                ? 'test'
                : selectedMatch.matchType === 'practice'
                  ? 'practice'
                  : 'friendly',
            players: {},
            createdByUid: profile.uid,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
          profile
        );
      }
      const newP: IndependentTeamPlayer = {
        id: `qp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        fullName: quickPlayerName.trim(),
        role: 'all_rounder',
        battingStyle: 'right_hand',
        bowlingStyle: 'right_arm_medium',
      };
      await addPlayerToIndependentTeam(targetTeamId, newP, profile);
      setQuickPlayerName('');
    }, `Added ${quickPlayerName.trim()} to squad.`);
  };

  const handleAutoFillBothTeams = async () => {
    if (!profile || !selectedMatch) return;
    await runScorerAction(async () => {
      const targetSize = Math.max(effectiveTeamSize, 2);
      const sides = [
        {
          id: selectedMatch.homeFranchiseId,
          meta: franchiseMap.get(selectedMatch.homeFranchiseId),
        },
        {
          id: selectedMatch.awayFranchiseId,
          meta: franchiseMap.get(selectedMatch.awayFranchiseId),
        },
      ];
      for (const side of sides) {
        const existingTeam = independentTeamMap.get(side.id);
        const existingPlayers = existingTeam?.players ? { ...existingTeam.players } : {};
        const count = Object.keys(existingPlayers).length;
        for (let i = count + 1; i <= targetSize; i += 1) {
          const pid = `auto_${side.id}_${i}`;
          existingPlayers[pid] = {
            id: pid,
            fullName: `${side.meta?.shortCode ?? 'TM'} Player ${i}`,
            role: i <= 5 ? 'batter' : i <= 8 ? 'all_rounder' : 'bowler',
            battingStyle: 'right_hand',
            bowlingStyle: i >= 6 ? 'right_arm_medium' : 'none',
          };
        }
        if (!existingTeam) {
          await createIndependentTeam(
            side.id,
            {
              id: side.id,
              name: side.meta?.name ?? side.id,
              shortCode: side.meta?.shortCode ?? 'TM',
              city: selectedMatch.venue,
              primaryColor: side.meta?.primaryColor ?? '#D4AF37',
              secondaryColor: '#0B162C',
              teamCategory:
                selectedMatch.matchType === 'test'
                  ? 'test'
                  : selectedMatch.matchType === 'practice'
                    ? 'practice'
                    : 'friendly',
              players: existingPlayers,
              createdByUid: profile.uid,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            },
            profile
          );
        } else if (count < targetSize) {
          await updateIndependentTeamPlayersBatch(side.id, existingPlayers, profile);
        }
      }
    }, `Auto-filled ${effectiveTeamSize}-player squads for both teams.`);
  };

  const handleRecordDelivery = async (runsBat: number) => {
    if (deliveryInFlightRef.current) return;
    if (!profile || !activeTournament || !selectedMatch || !currentInnings) return;
    if (!strikerId || !nonStrikerId || !bowlerId) {
      setError('Select Striker, Non-Striker, and active Bowler before recording a ball.');
      return;
    }
    if (strikerId === nonStrikerId) {
      setError('Striker and Non-Striker cannot be the same player.');
      return;
    }

    const clientOpId = createOperationId('ball');

    if (!canSyncRemote) {
      try {
        const seq =
          currentInningsBalls.reduce((max, b) => Math.max(max, b.sequenceNumber), 0) + 1;
        const draftBall: BallEvent = {
          ...createBallEventDraft({
            id: `offline_${Date.now()}_${seq}`,
            matchId: selectedMatch.id,
            tournamentId: activeTournament.id,
            innings: {
              ...currentInnings,
              legalBalls: computedSummary?.legalBalls ?? currentInnings.legalBalls,
            },
            sequenceNumber: seq,
            strikerPlayerId: strikerId,
            nonStrikerPlayerId: nonStrikerId,
            bowlerPlayerId: bowlerId,
            runsBat,
            extraType,
            extraRuns: extraType ? extraRunsInput : 0,
            isWicket,
            dismissalType: isWicket ? dismissalType : null,
            dismissedPlayerId: isWicket ? (dismissedPlayerId || strikerId) : null,
            fielderPlayerId: isWicket ? (fielderPlayerId || null) : null,
            commentary: customCommentary,
            recordedByUid: profile.uid,
            config,
            playerNames: playerNamesMap,
          }),
          clientOpId,
        };
        const nextQueued = [...(offlineDraft?.queuedBalls ?? []), draftBall];
        const nextDraft: OfflineScoringDraft = {
          tournamentId: activeTournament.id,
          matchId: selectedMatch.id,
          inningsId: currentInnings.id,
          queuedBalls: nextQueued,
          updatedAt: Date.now(),
        };
        saveOfflineScoringDraft(nextDraft);
        setOfflineDraft(nextDraft);
        setIsWicket(false);
        setExtraType(null);
        setCustomCommentary('');
        setNotice(
          `Captured ball locally offline (${nextQueued.length} unsynced). Live broadcast viewers will update ONLY after reconnecting and syncing.`
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Invalid offline delivery.');
      }
      return;
    }

    deliveryInFlightRef.current = true;
    try {
      await runScorerAction(async () => {
        await recordBallAndSyncInnings({
          tournament: activeTournament,
          match: selectedMatch,
          innings: currentInnings,
          existingInningsBalls: currentInningsBalls,
          runsBat,
          extraType,
          extraRuns: extraType ? extraRunsInput : 0,
          isWicket,
          dismissalType: isWicket ? dismissalType : null,
          dismissedPlayerId: isWicket ? (dismissedPlayerId || strikerId) : null,
          fielderPlayerId: isWicket ? (fielderPlayerId || null) : null,
          commentary: customCommentary,
          strikerId,
          nonStrikerId,
          bowlerId,
          playerNames: playerNamesMap,
          actor: profile,
          clientOpId,
        });
        setIsWicket(false);
        setExtraType(null);
        setCustomCommentary('');
      });
    } finally {
      deliveryInFlightRef.current = false;
    }
  };

  const handleSyncOfflineDraft = async () => {
    if (!profile || !activeTournament || !selectedMatch || !currentInnings || !offlineDraft) return;
    if (!canSyncRemote) {
      setError('Still offline or connecting to Firebase. Wait for live sync before pushing local balls.');
      return;
    }
    await runScorerAction(async () => {
      let rollingInnings = currentInnings;
      let rollingBalls = (ballsByMatch[selectedMatch.id] ?? []).filter(
        (b) => b.inningsId === currentInnings.id
      );
      for (const qBall of offlineDraft.queuedBalls) {
        if (qBall.clientOpId && rollingBalls.some((b) => b.clientOpId === qBall.clientOpId)) {
          continue;
        }
        const res = await recordBallAndSyncInnings({
          tournament: activeTournament,
          match: selectedMatch,
          innings: rollingInnings,
          existingInningsBalls: rollingBalls,
          runsBat: qBall.runsBat,
          extraType: qBall.extraType,
          extraRuns: qBall.extraRuns,
          isWicket: qBall.isWicket,
          dismissalType: qBall.dismissalType,
          dismissedPlayerId: qBall.dismissedPlayerId,
          fielderPlayerId: qBall.fielderPlayerId,
          commentary: qBall.commentary,
          strikerId: qBall.strikerPlayerId,
          nonStrikerId: qBall.nonStrikerPlayerId,
          bowlerId: qBall.bowlerPlayerId,
          playerNames: playerNamesMap,
          actor: profile,
          correctionReason: 'Synced revalidated offline draft ball',
          clientOpId: qBall.clientOpId ?? createOperationId('syncball'),
        });
        rollingInnings = res.nextInnings;
        rollingBalls = [...rollingBalls, res.ball];
      }
      clearOfflineScoringDraft(activeTournament.id, selectedMatch.id);
      setOfflineDraft(null);
    }, `Revalidated and synced ${offlineDraft.queuedBalls.length} local offline ball(s) to live RTDB.`);
  };

  // Determine next innings number & teams (supports both 2-innings Limited Overs and 1..4-innings Test matches)
  const isTestMatch = selectedMatch?.matchType === 'test';
  const setupInningsNumber: 1 | 2 | 3 | 4 | null = useMemo(() => {
    if (!selectedMatch) return null;
    if (isTestMatch) {
      if (!regInnings1) return 1;
      if (testEval?.status === 'completed') return null;
      return testEval?.nextInningsNumber ?? null;
    }
    if (!regInnings1) return 1;
    if (regInnings1.isCompleted && !regInnings2) return 2;
    return null;
  }, [selectedMatch, isTestMatch, regInnings1, regInnings2, testEval]);

  const setupTeams = useMemo(() => {
    if (!selectedMatch || !setupInningsNumber) return { batId: '', bowlId: '' };
    if (setupInningsNumber === 1) {
      const tWin =
        tossWinnerId || selectedMatch.tossWinnerFranchiseId || selectedMatch.homeFranchiseId;
      const dec = selectedMatch.tossDecision ?? tossDecision;
      const other =
        tWin === selectedMatch.homeFranchiseId
          ? selectedMatch.awayFranchiseId
          : selectedMatch.homeFranchiseId;
      return dec === 'bat' ? { batId: tWin, bowlId: other } : { batId: other, bowlId: tWin };
    }
    if (setupInningsNumber === 2 && regInnings1) {
      return {
        batId: regInnings1.bowlingFranchiseId,
        bowlId: regInnings1.battingFranchiseId,
      };
    }
    if (isTestMatch && setupInningsNumber === 3 && regInnings1 && regInnings2) {
      if (testEval?.followOnAvailable && enforceFollowOnChoice) {
        return {
          batId: regInnings2.battingFranchiseId,
          bowlId: regInnings1.battingFranchiseId,
        };
      }
      return {
        batId: regInnings1.battingFranchiseId,
        bowlId: regInnings2.battingFranchiseId,
      };
    }
    if (isTestMatch && setupInningsNumber === 4 && testEval?.nextBattingTeamId && testEval?.nextBowlingTeamId) {
      return {
        batId: testEval.nextBattingTeamId,
        bowlId: testEval.nextBowlingTeamId,
      };
    }
    return { batId: '', bowlId: '' };
  }, [
    selectedMatch,
    setupInningsNumber,
    regInnings1,
    regInnings2,
    isTestMatch,
    testEval,
    enforceFollowOnChoice,
    tossWinnerId,
    tossDecision,
  ]);

  const setupBatRoster = useMemo(() => {
    if (!selectedMatch || !setupTeams.batId) return [];
    const xi =
      setupTeams.batId === selectedMatch.homeFranchiseId
        ? selectedMatch.homePlayingXI
        : selectedMatch.awayPlayingXI;
    return getTeamRoster(setupTeams.batId, xi);
  }, [selectedMatch, setupTeams.batId, squadsByFranchise, players, playerMap, isStandaloneScope, independentTeamMap]);

  const setupBowlRoster = useMemo(() => {
    if (!selectedMatch || !setupTeams.bowlId) return [];
    const xi =
      setupTeams.bowlId === selectedMatch.homeFranchiseId
        ? selectedMatch.homePlayingXI
        : selectedMatch.awayPlayingXI;
    return getTeamRoster(setupTeams.bowlId, xi);
  }, [selectedMatch, setupTeams.bowlId, squadsByFranchise, players, playerMap, isStandaloneScope, independentTeamMap]);

  const maxBowlerOvers = isTestMatch
    ? 999
    : (selectedMatch?.maxOversPerBowler ?? config.maxOversPerBowler);
  const isOverBoundary = Boolean(
    computedSummary && computedSummary.legalBalls > 0 && computedSummary.legalBalls % 6 === 0
  );

  const scoringSyncState = busy
    ? 'syncing'
    : !canSyncRemote
      ? 'offline_draft'
      : lastSyncedAt
        ? 'saved'
        : 'idle';

  const canFinalizeTest = Boolean(
    isTestMatch && (testEval?.status === 'completed' || regInnings.length >= 2)
  );
  const canFinalizeLimited = Boolean(!isTestMatch && regInnings1 && regInnings2);

  return (
    <div className="space-y-6">
      <RoleHeroBanner
        compact
        kicker={`Scoring Workspace · ${isChiefScorer ? 'Chief Scorer Authority' : 'Match Scorer'}`}
        title="Official Cricket Scoring Console"
        subtitle="Ball-by-ball tactical pad for Tournament, Test Multi-Day, Friendly, and Practice matches with flexible team sizes and offline recovery."
        imageSrc={stadiumHeroImg}
        imageAlt="Floodlit cricket stadium pitch"
        rightSlot={
          <div className="flex flex-wrap items-center gap-3">
            <AutoSaveStatusBadge
              state={scoringSyncState}
              lastSavedAt={lastSyncedAt}
              detail={
                !canSyncRemote
                  ? 'Offline — local ball queue active (not synced to server)'
                  : undefined
              }
            />
            <select
              value={selectedTournamentId}
              onChange={(e) => {
                setSelectedTournamentId(e.target.value);
                setSelectedMatchId('');
              }}
              aria-label="Select Scoring Workspace"
              className="min-h-[44px] rounded-xl border border-[#D4AF37]/30 bg-[#050A14]/90 px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
            >
              <option value={STANDALONE_TOURNAMENT_ID}>
                Standalone Matches ({standaloneMatches.length})
              </option>
              {tournaments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.format})
                </option>
              ))}
            </select>
          </div>
        }
      />

      {/* Role Tier Permission Summary */}
      <GlassPanel accent={isChiefScorer ? 'gold' : 'obsidian'} className="p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            {isChiefScorer ? (
              <Award className="mt-0.5 h-5 w-5 shrink-0 text-[#D4AF37]" />
            ) : (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-slate-300" />
            )}
            <p className="text-xs text-slate-300">
              {isChiefScorer
                ? 'Chief Scorer Authority: Live scoring, Test session & declaration control, audited ball undo, Super Over launches, and match finalization.'
                : 'Standard Scorer Authority: Live ball-by-ball capture and audited undo on assigned matches. Match finalization requires Chief Scorer or Admin.'}
            </p>
          </div>
          <span className="font-mono-tabular text-xs font-semibold text-[#F4D576] shrink-0">
            Tier: {isChiefScorer ? 'chief_scorer' : 'scorer'}
          </span>
        </div>
      </GlassPanel>

      {/* Unsynced Local Offline Draft Recovery Banner */}
      {offlineDraft && offlineDraft.queuedBalls.length > 0 && (
        <div className="rounded-xl border border-amber-400/50 bg-amber-950/55 p-4 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0" />
            <div>
              <p className="font-bold text-white">
                UNSYNCED LOCAL DRAFT ({offlineDraft.queuedBalls.length} ball(s) captured offline)
              </p>
              <p className="text-amber-200">
                Stored locally in browser only — NOT synced to live viewers or Firebase until you click Revalidate &amp; Sync.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canSyncRemote || busy}
              onClick={() => void handleSyncOfflineDraft()}
              className="gold-metallic-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-lg px-4 font-semibold disabled:opacity-40 whitespace-nowrap"
            >
              <UploadCloud className="h-4 w-4" /> Revalidate &amp; Sync Draft
            </button>
            <button
              type="button"
              onClick={() => {
                if (!activeTournament || !selectedMatch) return;
                clearOfflineScoringDraft(activeTournament.id, selectedMatch.id);
                setOfflineDraft(null);
              }}
              className="min-h-[42px] rounded-lg border border-white/20 px-3 text-slate-200 hover:bg-white/5"
            >
              Discard Draft
            </button>
          </div>
        </div>
      )}

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-4 py-3 text-sm text-[#F4D576]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="p-1 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {loading ? (
        <DashboardSkeleton label="Loading scoring workspace..." />
      ) : assignedMatches.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-5 w-5" />}
          title="No Fixtures Found in Selected Workspace"
          description={
            isStandaloneScope
              ? 'No standalone matches scheduled yet. Create a Test, Friendly, or Practice match in Unified Match Hub.'
              : isChiefScorer
                ? 'No scheduled matches exist in this tournament yet. Generate fixtures in Admin -> Matches & Fixtures or switch the dropdown above to Standalone Matches.'
                : 'No fixtures are assigned to your scorer UID yet.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Match Queue */}
          <GlassPanel accent="obsidian" className="lg:col-span-3 p-4 space-y-2.5">
            <h2 className="font-display text-base font-semibold text-white">
              Match Queue ({assignedMatches.length})
            </h2>
            {assignedMatches.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelectedMatchId(m.id)}
                className={`w-full min-h-[60px] rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                  selectedMatch?.id === m.id
                    ? 'border-[#D4AF37] bg-[#D4AF37]/15'
                    : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.05]'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    #{m.matchNumber} · {(m.matchType ?? 'tournament').toUpperCase()} ·{' '}
                    {m.playingTeamSize ?? 11}v{m.playingTeamSize ?? 11}
                  </span>
                  <span className="text-[#F4D576] uppercase">
                    {formatRoleLabel(m.status)}
                    {m.isScorecardLocked ? ' 🔒' : ''}
                  </span>
                </div>
                <p className="mt-1 font-semibold text-white">
                  {franchiseMap.get(m.homeFranchiseId)?.shortCode ??
                    m.homeTeamShortCode ??
                    m.homeFranchiseId}{' '}
                  vs{' '}
                  {franchiseMap.get(m.awayFranchiseId)?.shortCode ??
                    m.awayTeamShortCode ??
                    m.awayFranchiseId}
                </p>
              </button>
            ))}
          </GlassPanel>

          {/* Main Scoring Desk */}
          <div className="lg:col-span-9 space-y-6">
            {!selectedMatch || !activeTournament || !profile ? null : (
              <>
                {/* Match Banner */}
                <GlassPanel accent="gold" className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs text-[#F4D576]">
                        Match #{selectedMatch.matchNumber} ·{' '}
                        {formatRoleLabel(selectedMatch.matchType ?? 'tournament')} ·{' '}
                        {effectiveTeamSize}-a-side · {selectedMatch.venue}
                      </p>
                      <h2 className="mt-1 font-display text-xl font-bold text-white">
                        {franchiseMap.get(selectedMatch.homeFranchiseId)?.name ??
                          selectedMatch.homeTeamName ??
                          selectedMatch.homeFranchiseId}{' '}
                        vs{' '}
                        {franchiseMap.get(selectedMatch.awayFranchiseId)?.name ??
                          selectedMatch.awayTeamName ??
                          selectedMatch.awayFranchiseId}
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Pause / Resume control for Test & Practice matches */}
                      {isChiefScorer &&
                        selectedMatch.status !== 'completed' &&
                        selectedMatch.status !== 'abandoned' &&
                        (selectedMatch.matchType === 'test' ||
                          selectedMatch.matchType === 'practice') && (
                          <button
                            type="button"
                            disabled={busy || !canSyncRemote}
                            onClick={() => {
                              const nextStatus =
                                selectedMatch.status === 'paused' ? 'live' : 'paused';
                              void runScorerAction(
                                () =>
                                  updateMatchDetails(
                                    activeTournament.id,
                                    selectedMatch.id,
                                    { status: nextStatus },
                                    profile,
                                    `${nextStatus === 'paused' ? 'Paused' : 'Resumed'} Match #${selectedMatch.matchNumber}`
                                  ),
                                `Match ${nextStatus === 'paused' ? 'paused' : 'resumed'}.`
                              );
                            }}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-semibold text-white hover:bg-white/10"
                          >
                            {selectedMatch.status === 'paused' ? (
                              <>
                                <Play className="h-3.5 w-3.5 text-emerald-400" /> Resume Play
                              </>
                            ) : (
                              <>
                                <Pause className="h-3.5 w-3.5 text-amber-300" /> Pause Session
                              </>
                            )}
                          </button>
                        )}

                      {selectedMatch.isScorecardLocked && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200">
                          <Lock className="h-3.5 w-3.5" /> Locked by Admin
                        </span>
                      )}
                      {profile.role === 'admin' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runScorerAction(
                              () =>
                                toggleMatchScorecardLock(
                                  activeTournament.id,
                                  selectedMatch,
                                  !selectedMatch.isScorecardLocked,
                                  'Scorer workspace toggle',
                                  profile
                                ),
                              selectedMatch.isScorecardLocked
                                ? 'Scorecard unlocked.'
                                : 'Scorecard locked.'
                            )
                          }
                          className="min-h-[40px] rounded-lg border border-white/15 bg-white/5 px-3 text-xs text-white hover:bg-white/10"
                        >
                          {selectedMatch.isScorecardLocked ? 'Unlock Scorecard' : 'Lock Scorecard'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Test Match Day / Session / Lead Strip */}
                  {isTestMatch && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/25 bg-sky-950/30 px-3.5 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-semibold text-sky-300">
                          Day {selectedMatch.testState?.currentDay ?? 1} of{' '}
                          {selectedMatch.testConfig?.durationDays ?? 5} · {testSessionName} Session
                        </span>
                        {testEval?.leadSummary && (
                          <span className="rounded-md bg-white/10 px-2 py-0.5 font-medium text-[#F4D576]">
                            {testEval.leadSummary}
                          </span>
                        )}
                      </div>
                      {isChiefScorer && selectedMatch.status !== 'completed' && (
                        <div className="flex items-center gap-2">
                          <select
                            value={selectedMatch.testState?.currentDay ?? 1}
                            onChange={(e) => {
                              const nextDay = Number(e.target.value);
                              void runScorerAction(() =>
                                updateMatchDetails(
                                  activeTournament.id,
                                  selectedMatch.id,
                                  {
                                    testState: {
                                      ...(selectedMatch.testState ?? {
                                        currentDay: 1,
                                        followOnAvailable: Boolean(testEval?.followOnAvailable),
                                        followOnEnforced: false,
                                      }),
                                      currentDay: nextDay,
                                    },
                                  },
                                  profile,
                                  `Set Test match to Day ${nextDay}`
                                )
                              );
                            }}
                            aria-label="Test Match Day"
                            className="min-h-[32px] rounded-lg border border-white/15 bg-[#050A14] px-2 text-xs text-white"
                          >
                            {Array.from(
                              { length: selectedMatch.testConfig?.durationDays ?? 5 },
                              (_, i) => i + 1
                            ).map((d) => (
                              <option key={d} value={d}>
                                Day {d}
                              </option>
                            ))}
                          </select>
                          <select
                            value={testSessionName}
                            onChange={(e) =>
                              setTestSessionName(
                                e.target.value as 'Morning' | 'Afternoon' | 'Evening'
                              )
                            }
                            aria-label="Test Match Session"
                            className="min-h-[32px] rounded-lg border border-white/15 bg-[#050A14] px-2 text-xs text-white"
                          >
                            <option value="Morning">Morning</option>
                            <option value="Afternoon">Afternoon</option>
                            <option value="Evening">Evening</option>
                          </select>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Innings Switcher Tabs */}
                  {matchInnings.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {matchInnings.map((inn) => (
                        <button
                          key={inn.id}
                          type="button"
                          onClick={() => setActiveInningsId(inn.id)}
                          className={`min-h-[40px] rounded-xl px-3.5 text-xs font-semibold transition whitespace-nowrap ${
                            currentInnings?.id === inn.id
                              ? 'gold-metallic-btn'
                              : 'border border-white/15 bg-[#050A14]/80 text-slate-200 hover:bg-white/5'
                          }`}
                        >
                          {inn.isSuperOver
                            ? `SO #${inn.superOverNumber} Inn ${inn.inningsNumber}`
                            : `Innings ${inn.inningsNumber}${inn.declared ? 'd' : ''}`}{' '}
                          ({franchiseMap.get(inn.battingFranchiseId)?.shortCode ?? 'TEAM'}:{' '}
                          {inn.runs}/{inn.wickets} · {formatOversFromBalls(inn.legalBalls)})
                        </button>
                      ))}
                    </div>
                  )}
                </GlassPanel>

                {/* Start Next Innings Setup (Supports 1..2 Limited Overs or 1..4 Test Cricket) */}
                {setupInningsNumber !== null &&
                  selectedMatch.status !== 'completed' &&
                  selectedMatch.status !== 'abandoned' &&
                  selectedMatch.status !== 'super_over' &&
                  !matchInnings.some((i) => !i.isSuperOver && !i.isCompleted) && (
                    <GlassPanel accent="obsidian" className="p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display text-base font-semibold text-white">
                          {setupInningsNumber === 1
                            ? 'Toss & Start Innings 1'
                            : isTestMatch
                              ? `Start Test Innings ${setupInningsNumber} (${franchiseMap.get(setupTeams.batId)?.shortCode ?? 'BAT'}${
                                  setupInningsNumber === 4 && testEval?.fourthInningsTarget
                                    ? ` · Target: ${testEval.fourthInningsTarget}`
                                    : ''
                                })`
                              : `Start Innings 2 Chase (Target: ${(regInnings1?.runs ?? 0) + 1})`}
                        </h3>

                        {isTestMatch &&
                          setupInningsNumber === 3 &&
                          testEval?.followOnAvailable && (
                            <label className="flex items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={enforceFollowOnChoice}
                                onChange={(e) => setEnforceFollowOnChoice(e.target.checked)}
                                className="accent-[#D4AF37]"
                              />
                              Enforce Follow-On ({franchiseMap.get(regInnings2?.battingFranchiseId ?? '')?.shortCode} to bat again)
                            </label>
                          )}
                      </div>

                      {/* Standalone Quick-Squad Builder Helper if either team lacks players */}
                      {isStandaloneScope &&
                        (setupBatRoster.length < 2 || setupBowlRoster.length < 1) && (
                          <div className="rounded-xl border border-amber-400/35 bg-amber-950/30 p-4 space-y-3 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="font-bold text-amber-200">
                                  Squad Players Needed Before Starting Innings
                                </p>
                                <p className="text-slate-300 mt-0.5">
                                  Batting squad has {setupBatRoster.length} player(s) (need 2+); Bowling squad has {setupBowlRoster.length} (need 1+). Add players below or auto-fill {effectiveTeamSize}-player squads.
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={busy || !canSyncRemote}
                                onClick={() => void handleAutoFillBothTeams()}
                                className="gold-metallic-btn inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 font-semibold"
                              >
                                <UserPlus className="h-3.5 w-3.5" /> Auto-Fill {effectiveTeamSize}-Player Squads
                              </button>
                            </div>
                            <form
                              onSubmit={handleQuickAddPlayer}
                              className="flex flex-wrap items-center gap-2"
                            >
                              <select
                                value={quickPlayerTeamSide}
                                onChange={(e) =>
                                  setQuickPlayerTeamSide(e.target.value as 'home' | 'away')
                                }
                                className="min-h-[36px] rounded-lg border border-white/15 bg-[#050A14] px-2.5 text-white"
                              >
                                <option value="home">
                                  {franchiseMap.get(selectedMatch.homeFranchiseId)?.shortCode ?? 'Home'}
                                </option>
                                <option value="away">
                                  {franchiseMap.get(selectedMatch.awayFranchiseId)?.shortCode ?? 'Away'}
                                </option>
                              </select>
                              <input
                                type="text"
                                required
                                placeholder="Add player name..."
                                value={quickPlayerName}
                                onChange={(e) => setQuickPlayerName(e.target.value)}
                                className="flex-1 min-w-[160px] min-h-[36px] rounded-lg border border-white/15 bg-[#050A14] px-3 text-white"
                              />
                              <button
                                type="submit"
                                disabled={busy}
                                className="min-h-[36px] rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/20 px-3 font-semibold text-[#F4D576]"
                              >
                                + Add Player
                              </button>
                            </form>
                          </div>
                        )}

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-5 text-xs">
                        {setupInningsNumber === 1 && (
                          <>
                            <select
                              value={tossWinnerId || selectedMatch.homeFranchiseId}
                              onChange={(e) => setTossWinnerId(e.target.value)}
                              className="min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-white"
                            >
                              <option value={selectedMatch.homeFranchiseId}>
                                Toss:{' '}
                                {franchiseMap.get(selectedMatch.homeFranchiseId)?.shortCode ?? 'Home'}
                              </option>
                              <option value={selectedMatch.awayFranchiseId}>
                                Toss:{' '}
                                {franchiseMap.get(selectedMatch.awayFranchiseId)?.shortCode ?? 'Away'}
                              </option>
                            </select>
                            <select
                              value={tossDecision}
                              onChange={(e) =>
                                setTossDecision(e.target.value as 'bat' | 'bowl')
                              }
                              className="min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-white"
                            >
                              <option value="bat">Elected to Bat</option>
                              <option value="bowl">Elected to Bowl</option>
                            </select>
                          </>
                        )}
                        <select
                          value={openStrikerId || setupBatRoster[0]?.id || ''}
                          onChange={(e) => setOpenStrikerId(e.target.value)}
                          className="min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-white"
                        >
                          <option value="">
                            Striker ({franchiseMap.get(setupTeams.batId)?.shortCode})
                          </option>
                          {setupBatRoster.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.fullName}
                            </option>
                          ))}
                        </select>
                        <select
                          value={openNonStrikerId || setupBatRoster[1]?.id || ''}
                          onChange={(e) => setOpenNonStrikerId(e.target.value)}
                          className="min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-white"
                        >
                          <option value="">Non-Striker</option>
                          {setupBatRoster.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.fullName}
                            </option>
                          ))}
                        </select>
                        <select
                          value={openBowlerId || setupBowlRoster[0]?.id || ''}
                          onChange={(e) => setOpenBowlerId(e.target.value)}
                          className="min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-white"
                        >
                          <option value="">Opening Bowler</option>
                          {setupBowlRoster.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.fullName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          !canSyncRemote ||
                          setupBatRoster.length < 2 ||
                          setupBowlRoster.length < 1
                        }
                        onClick={() => {
                          const sId = openStrikerId || setupBatRoster[0]?.id;
                          const nsId = openNonStrikerId || setupBatRoster[1]?.id;
                          const bId = openBowlerId || setupBowlRoster[0]?.id;
                          if (!sId || !nsId || !bId || sId === nsId) {
                            setError('Select two distinct opening batters and an opening bowler.');
                            return;
                          }
                          const computedTarget =
                            isTestMatch && setupInningsNumber === 4
                              ? testEval?.fourthInningsTarget ?? null
                              : !isTestMatch && setupInningsNumber === 2 && regInnings1
                                ? regInnings1.runs + 1
                                : isTestMatch &&
                                    selectedMatch.testConfig?.inningsPerTeam === 1 &&
                                    setupInningsNumber === 2 &&
                                    regInnings1
                                  ? regInnings1.runs + 1
                                  : null;

                          void runScorerAction(async () => {
                            if (setupInningsNumber === 1 && isChiefScorer) {
                              await updateMatchDetails(
                                activeTournament.id,
                                selectedMatch.id,
                                {
                                  tossWinnerFranchiseId:
                                    tossWinnerId || selectedMatch.homeFranchiseId,
                                  tossDecision,
                                },
                                profile,
                                `Recorded toss on Match #${selectedMatch.matchNumber}`
                              );
                            }
                            await startMatchInnings({
                              tournament: activeTournament,
                              match: selectedMatch,
                              inningsNumber: setupInningsNumber,
                              battingFranchiseId: setupTeams.batId,
                              bowlingFranchiseId: setupTeams.bowlId,
                              strikerId: sId,
                              nonStrikerId: nsId,
                              bowlerId: bId,
                              targetRuns: computedTarget,
                              followOnInnings:
                                isTestMatch && setupInningsNumber === 3 && enforceFollowOnChoice,
                              dayNumber: selectedMatch.testState?.currentDay ?? 1,
                              sessionName: testSessionName,
                              actor: profile,
                            });
                            clearLocalFormDraft(
                              `scorer_openers_${activeTournament.id}_${selectedMatch.id}`
                            );
                          }, `Started Innings ${setupInningsNumber}!`);
                        }}
                        className="gold-metallic-btn min-h-[44px] rounded-xl px-5 text-xs font-bold disabled:opacity-40"
                      >
                        Start Innings {setupInningsNumber}
                      </button>
                    </GlassPanel>
                  )}

                {/* Live Ball-by-Ball Scoring Pad */}
                {currentInnings && computedSummary && (
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <GlassPanel accent="obsidian" className="lg:col-span-7 p-6 space-y-5">
                      {/* Scoreboard Summary */}
                      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-4">
                        <div>
                          <p className="text-xs text-[#F4D576] font-semibold">
                            {franchiseMap.get(currentInnings.battingFranchiseId)?.name ??
                              currentInnings.battingFranchiseId}{' '}
                            Batting
                            {currentInnings.isSuperOver
                              ? ` · SUPER OVER #${currentInnings.superOverNumber}`
                              : isTestMatch
                                ? ` · Innings ${currentInnings.inningsNumber}${
                                    currentInnings.followOnInnings ? ' (f/o)' : ''
                                  }${currentInnings.declared ? ' (Declared)' : ''}`
                                : ''}
                          </p>
                          <p className="mt-1 font-mono-tabular text-4xl font-bold text-white">
                            <AnimatedNumber value={computedSummary.runs} />/
                            <AnimatedNumber value={computedSummary.wickets} />{' '}
                            <span className="text-lg font-normal text-slate-300">
                              ({computedSummary.oversDisplay}
                              {isTestMatch
                                ? ' ov'
                                : ` / ${formatOversFromBalls(currentInnings.maxBalls)} ov`}
                              )
                            </span>
                          </p>
                        </div>

                        <div className="text-right text-xs text-slate-300 space-y-1 font-mono-tabular">
                          <p>
                            {t.crr}: <strong className="text-white">{computedSummary.currentRunRate}</strong>
                            {computedSummary.requiredRunRate !== null && !isTestMatch && (
                              <>
                                {' '}
                                · {t.rrr}:{' '}
                                <strong className="text-[#F4D576]">
                                  {computedSummary.requiredRunRate}
                                </strong>
                              </>
                            )}
                          </p>
                          {currentInnings.targetRuns && (
                            <p className="text-[#F4D576]">
                              {t.target}: {currentInnings.targetRuns} (Need{' '}
                              {Math.max(0, currentInnings.targetRuns - computedSummary.runs)}
                              {!isTestMatch &&
                                ` off ${Math.max(0, currentInnings.maxBalls - computedSummary.legalBalls)}b`}
                              )
                            </p>
                          )}
                          <p>
                            {t.extras}: {computedSummary.totalExtras} (Wd {computedSummary.extras.wides},
                            Nb {computedSummary.extras.noBalls}, B {computedSummary.extras.byes}, Lb{' '}
                            {computedSummary.extras.legByes})
                          </p>
                        </div>
                      </div>

                      {/* Declaration button for active Test Innings */}
                      {isTestMatch &&
                        isChiefScorer &&
                        !currentInnings.isSuperOver &&
                        !currentInnings.isCompleted &&
                        !currentInnings.declared &&
                        (selectedMatch.testConfig?.allowDeclaration ?? true) && (
                          <div className="flex items-center justify-end">
                            <button
                              type="button"
                              disabled={busy || !canSyncRemote}
                              onClick={() =>
                                void runScorerAction(
                                  () =>
                                    declareTestInnings({
                                      tournament: activeTournament,
                                      match: selectedMatch,
                                      innings: {
                                        ...currentInnings,
                                        runs: computedSummary.runs,
                                        wickets: computedSummary.wickets,
                                        legalBalls: computedSummary.legalBalls,
                                      },
                                      actor: profile,
                                    }),
                                  `Declared Innings ${currentInnings.inningsNumber} closed.`
                                )
                              }
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                            >
                              <Flag className="h-3.5 w-3.5" /> Declare Innings Closed
                            </button>
                          </div>
                        )}

                      {/* Active Batters & Bowler Controls */}
                      {!computedSummary.isCompleted &&
                        !currentInnings.declared &&
                        !(selectedMatch.isScorecardLocked && profile.role !== 'admin') && (
                          <div className="space-y-4">
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                              <label className="block text-slate-300">
                                Striker *
                                <select
                                  value={strikerId}
                                  onChange={(e) => setStrikerId(e.target.value)}
                                  className="mt-1 w-full min-h-[44px] rounded-xl border border-[#D4AF37]/40 bg-[#050A14] px-2.5 text-white"
                                >
                                  <option value="">Select Striker</option>
                                  {battingRoster
                                    .filter((p) => !computedSummary.batting[p.id]?.isOut)
                                    .map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.fullName} ({computedSummary.batting[p.id]?.runs ?? 0}* (
                                        {computedSummary.batting[p.id]?.balls ?? 0}))
                                      </option>
                                    ))}
                                </select>
                              </label>
                              <label className="block text-slate-300">
                                Non-Striker *
                                <select
                                  value={nonStrikerId}
                                  onChange={(e) => setNonStrikerId(e.target.value)}
                                  className="mt-1 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-2.5 text-white"
                                >
                                  <option value="">Select Non-Striker</option>
                                  {battingRoster
                                    .filter((p) => !computedSummary.batting[p.id]?.isOut)
                                    .map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.fullName} ({computedSummary.batting[p.id]?.runs ?? 0} (
                                        {computedSummary.batting[p.id]?.balls ?? 0}))
                                      </option>
                                    ))}
                                </select>
                              </label>
                              <label className="block text-slate-300">
                                Bowler * {isOverBoundary ? '(New Over)' : ''}
                                <select
                                  value={bowlerId}
                                  onChange={(e) => setBowlerId(e.target.value)}
                                  className="mt-1 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-2.5 text-white"
                                >
                                  <option value="">Select Bowler</option>
                                  {bowlingRoster.map((p) => {
                                    const bStats = computedSummary.bowling[p.id];
                                    const balls = bStats?.legalBalls ?? 0;
                                    const quotaFull =
                                      !isTestMatch &&
                                      !currentInnings.isSuperOver &&
                                      balls >= maxBowlerOvers * 6;
                                    const consecutive =
                                      !currentInnings.isSuperOver &&
                                      isOverBoundary &&
                                      computedSummary.lastCompletedBowlerId === p.id;
                                    return (
                                      <option
                                        key={p.id}
                                        value={p.id}
                                        disabled={quotaFull || consecutive}
                                      >
                                        {p.fullName} ({formatOversFromBalls(balls)}-{bStats?.runsConceded ?? 0}-
                                        {bStats?.wickets ?? 0})
                                        {quotaFull ? ' [MAX]' : consecutive ? ' [PREV OVER]' : ''}
                                      </option>
                                    );
                                  })}
                                </select>
                              </label>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  const tmp = strikerId;
                                  setStrikerId(nonStrikerId);
                                  setNonStrikerId(tmp);
                                }}
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 text-xs text-slate-200 hover:bg-white/10"
                              >
                                <ArrowLeftRight className="h-3.5 w-3.5 text-[#D4AF37]" /> Swap Strike
                              </button>
                              <span className="font-mono-tabular text-xs text-slate-400">
                                Recent: {computedSummary.recentBalls.join(' · ') || '—'}
                              </span>
                            </div>

                            {/* Extras & Wicket Toggles */}
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-6 text-xs">
                              {(
                                [
                                  [null, 'Bat Runs'],
                                  ['wide', t.wide],
                                  ['no_ball', t.noBall],
                                  ['bye', t.bye],
                                  ['leg_bye', t.legBye],
                                  ['penalty', t.penaltyRuns],
                                ] as const
                              ).map(([val, label]) => (
                                <button
                                  key={String(val)}
                                  type="button"
                                  onClick={() => setExtraType(val)}
                                  className={`min-h-[42px] rounded-lg border px-2 font-medium transition ${
                                    extraType === val
                                      ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#F4D576]'
                                      : 'border-white/15 bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                                  }`}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>

                            {extraType && (
                              <div className="flex flex-wrap items-center gap-3 text-xs">
                                <label className="flex items-center gap-2 text-slate-300">
                                  Total Extra Runs:
                                  <input
                                    type="number"
                                    min={1}
                                    max={10}
                                    value={extraRunsInput}
                                    onChange={(e) => setExtraRunsInput(Number(e.target.value))}
                                    className="w-16 min-h-[40px] rounded-lg border border-white/15 bg-[#050A14] px-2 text-white font-mono-tabular"
                                  />
                                </label>
                              </div>
                            )}

                            {/* Wicket Switch + Legal Dismissal Types */}
                            <div className="rounded-xl border border-white/10 bg-[#050A14]/75 p-3 space-y-2.5 text-xs">
                              <label className="flex items-center gap-2 font-semibold text-rose-300 cursor-pointer min-h-[32px]">
                                <input
                                  type="checkbox"
                                  checked={isWicket}
                                  onChange={(e) => setIsWicket(e.target.checked)}
                                  className="h-4 w-4 accent-rose-500"
                                />
                                Wicket / Dismissal on This Delivery
                              </label>
                              {isWicket && (
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                  <select
                                    value={dismissalType}
                                    onChange={(e) =>
                                      setDismissalType(e.target.value as DismissalType)
                                    }
                                    className="min-h-[40px] rounded-lg border border-white/15 bg-[#0A1324] px-2 text-white"
                                  >
                                    {allowedDismissals.map((d) => (
                                      <option key={d} value={d}>
                                        {formatRoleLabel(d)}
                                      </option>
                                    ))}
                                  </select>
                                  <select
                                    value={dismissedPlayerId || strikerId}
                                    onChange={(e) => setDismissedPlayerId(e.target.value)}
                                    className="min-h-[40px] rounded-lg border border-white/15 bg-[#0A1324] px-2 text-white"
                                  >
                                    <option value={strikerId}>
                                      Out: {playerNamesMap.get(strikerId) ?? 'Striker'}
                                    </option>
                                    <option value={nonStrikerId}>
                                      Out: {playerNamesMap.get(nonStrikerId) ?? 'Non-Striker'}
                                    </option>
                                  </select>
                                  <select
                                    value={fielderPlayerId}
                                    onChange={(e) => setFielderPlayerId(e.target.value)}
                                    className="min-h-[40px] rounded-lg border border-white/15 bg-[#0A1324] px-2 text-white"
                                  >
                                    <option value="">Fielder (if caught/st/run out)</option>
                                    {bowlingRoster.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.fullName}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>

                            <input
                              type="text"
                              value={customCommentary}
                              onChange={(e) => setCustomCommentary(e.target.value)}
                              placeholder="Optional ball commentary note..."
                              className="w-full min-h-[42px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-xs text-white"
                            />

                            {/* Run Scoring Buttons */}
                            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
                              {[0, 1, 2, 3, 4, 6].map((r) => (
                                <button
                                  key={r}
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleRecordDelivery(r)}
                                  className={`min-h-[54px] rounded-xl font-mono-tabular text-lg font-bold transition active:scale-95 disabled:opacity-50 ${
                                    r === 4 || r === 6
                                      ? 'gold-metallic-btn shadow-md'
                                      : 'border border-white/20 bg-white/10 text-white hover:bg-white/15'
                                  }`}
                                >
                                  {r === 0 ? '• 0' : r}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                      {/* Audited Undo Last Ball */}
                      <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3 text-xs">
                        <input
                          type="text"
                          value={undoReason}
                          onChange={(e) => setUndoReason(e.target.value)}
                          placeholder="Audit reason for undo"
                          className="flex-1 min-h-[40px] rounded-lg border border-white/15 bg-[#050A14] px-3 text-white"
                        />
                        <button
                          type="button"
                          disabled={
                            busy ||
                            !canSyncRemote ||
                            currentInningsBalls.length === 0 ||
                            (selectedMatch.isScorecardLocked && profile.role !== 'admin')
                          }
                          onClick={() =>
                            void runScorerAction(
                              () =>
                                undoLastBallWithAudit({
                                  tournament: activeTournament,
                                  match: selectedMatch,
                                  innings: currentInnings,
                                  existingInningsBalls: currentInningsBalls,
                                  reason: undoReason,
                                  playerNames: playerNamesMap,
                                  actor: profile,
                                }),
                              'Undid last delivery and logged audit entry.'
                            )
                          }
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 text-rose-200 disabled:opacity-40 whitespace-nowrap"
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Undo Last Ball
                        </button>
                      </div>
                    </GlassPanel>

                    {/* Right Column: Mini Scorecard, Partnerships, FoW & Commentary */}
                    <GlassPanel accent="obsidian" className="lg:col-span-5 p-5 space-y-4">
                      <div>
                        <h3 className="font-display text-sm font-semibold text-white">
                          Batter &amp; Bowler Scorecard Lines
                        </h3>
                        <div className="mt-2 space-y-1 text-xs">
                          {Object.values(computedSummary.batting).map((b) => (
                            <div
                              key={b.playerId}
                              className="flex items-center justify-between rounded bg-white/[0.03] px-2.5 py-1.5"
                            >
                              <span className="text-white truncate">
                                {playerNamesMap.get(b.playerId) ?? b.playerId}
                                {!b.isOut && (b.playerId === strikerId ? '*' : '')}
                                <span className="ml-1.5 text-[11px] text-slate-400">
                                  ({b.dismissalText})
                                </span>
                              </span>
                              <span className="font-mono-tabular text-[#F4D576] shrink-0">
                                {b.runs} ({b.balls})
                              </span>
                            </div>
                          ))}
                        </div>
                        <div className="mt-3 space-y-1 text-xs">
                          {Object.values(computedSummary.bowling).map((bw) => (
                            <div
                              key={bw.playerId}
                              className="flex items-center justify-between rounded bg-white/[0.02] px-2.5 py-1.5 text-slate-300"
                            >
                              <span>{playerNamesMap.get(bw.playerId) ?? bw.playerId}</span>
                              <span className="font-mono-tabular">
                                {formatOversFromBalls(bw.legalBalls)}-{bw.maidens}-{bw.runsConceded}-
                                <strong className="text-white">{bw.wickets}</strong>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      {computedSummary.fallOfWickets.length > 0 && (
                        <div className="border-t border-white/10 pt-3">
                          <p className="text-xs font-semibold text-white">{t.fallOfWickets}</p>
                          <p className="mt-1 text-[11px] text-slate-300">
                            {computedSummary.fallOfWickets
                              .map(
                                (f) =>
                                  `${f.wicketNumber}-${f.scoreRuns} (${playerNamesMap.get(f.dismissedPlayerId) ?? 'Batter'}, ${f.oversDisplay})`
                              )
                              .join(' · ')}
                          </p>
                        </div>
                      )}

                      <div className="border-t border-white/10 pt-3">
                        <p className="text-xs font-semibold text-white">{t.commentary}</p>
                        <div className="mt-1.5 max-h-40 space-y-1 overflow-y-auto text-[11px] text-slate-300 pr-1">
                          {[...currentInningsBalls]
                            .reverse()
                            .slice(0, 15)
                            .map((ball) => (
                              <p
                                key={ball.id}
                                className="flex items-center justify-between gap-2 rounded bg-white/[0.02] px-2 py-1"
                              >
                                <span>{ball.commentary}</span>
                                {String(ball.id).startsWith('offline_') && (
                                  <span className="shrink-0 text-[10px] font-semibold text-amber-300">
                                    LOCAL
                                  </span>
                                )}
                              </p>
                            ))}
                        </div>
                      </div>
                    </GlassPanel>
                  </div>
                )}

                {/* Live Over-by-Over Manhattan Analytics */}
                {overSeries.length > 0 && (
                  <ManhattanOverChart
                    overs={overSeries}
                    title={`Live Over Progression (${
                      franchiseMap.get(currentInnings?.battingFranchiseId ?? '')?.shortCode ?? 'Innings'
                    })`}
                  />
                )}

                {/* Super Over & Chief Scorer Finalization Bar */}
                <GlassPanel accent="gold" className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-semibold text-white">
                        Match Outcome, {isTestMatch ? 'Draw Controls' : t.superOver} &amp; {t.submitScorecard}
                      </h3>
                      <p className="text-xs text-slate-300">
                        {isTestMatch
                          ? testEval?.resultSummary ?? 'Test match in progress'
                          : regEval?.resultSummary ?? 'Match awaiting start'}
                      </p>
                    </div>

                    {isChiefScorer &&
                      selectedMatch.status !== 'completed' &&
                      selectedMatch.status !== 'abandoned' && (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={playerOfMatchId}
                            onChange={(e) => setPlayerOfMatchId(e.target.value)}
                            className="min-h-[42px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-xs text-white"
                          >
                            <option value="">Player of the Match (Optional)</option>
                            {effectivePlayers.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.fullName}
                              </option>
                            ))}
                          </select>

                          {isTestMatch && (selectedMatch.testConfig?.drawOnTimeExpiry ?? true) && (
                            <button
                              type="button"
                              disabled={busy || !canSyncRemote || regInnings.length === 0}
                              onClick={() =>
                                void runScorerAction(
                                  () =>
                                    finalizeMatchAndStandings({
                                      tournament: activeTournament,
                                      match: selectedMatch,
                                      franchises,
                                      allMatches: activeMatchesSource,
                                      players: effectivePlayers,
                                      inningsByMatch,
                                      ballsByMatch,
                                      forceDraw: true,
                                      playerOfMatchId: playerOfMatchId || null,
                                      actor: profile,
                                    }),
                                  'Test match finalized as Drawn.'
                                )
                              }
                              className="min-h-[42px] rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 text-xs font-semibold text-amber-200 disabled:opacity-40 whitespace-nowrap"
                            >
                              Declare Match Drawn
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={
                              busy ||
                              !canSyncRemote ||
                              (!canFinalizeTest && !canFinalizeLimited)
                            }
                            onClick={() =>
                              void runScorerAction(
                                () =>
                                  finalizeMatchAndStandings({
                                    tournament: activeTournament,
                                    match: selectedMatch,
                                    franchises,
                                    allMatches: activeMatchesSource,
                                    players: effectivePlayers,
                                    inningsByMatch,
                                    ballsByMatch,
                                    playerOfMatchId: playerOfMatchId || null,
                                    actor: profile,
                                  }),
                                isStandaloneScope
                                  ? 'Standalone match result finalized cleanly (tournament tables unaffected).'
                                  : 'Match evaluated and Points Table / Player Stats synchronized.'
                              )
                            }
                            className="gold-metallic-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-bold disabled:opacity-40 whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-4 w-4" /> Finalize Match &amp; Standings
                          </button>
                        </div>
                      )}
                  </div>

                  {/* Super Over Controls (Limited Overs only) */}
                  {!isTestMatch &&
                    (selectedMatch.status === 'super_over' || regEval?.requiresSuperOver) && (
                      <div className="rounded-xl border border-[#D4AF37]/40 bg-[#050A14]/85 p-4 space-y-3 text-xs">
                        <div className="flex items-center gap-2 font-semibold text-[#F4D576]">
                          <Flame className="h-4 w-4" />
                          <span>
                            Super Over Workspace (Excluded from Regulation NRR · Separate Stats)
                          </span>
                        </div>

                        {(!latestSuperOver || latestSuperOver.status === 'tied') && regInnings2 && (
                          <button
                            type="button"
                            disabled={busy || !canSyncRemote}
                            onClick={() => {
                              const nextNum = (latestSuperOver?.superOverNumber ?? 0) + 1;
                              const firstBat = regInnings2.battingFranchiseId;
                              const secondBat = regInnings2.bowlingFranchiseId;
                              const r1 = getTeamRoster(firstBat);
                              const r2 = getTeamRoster(secondBat);
                              if (r1.length < 2 || r2.length < 1) {
                                setError('Insufficient roster players to start Super Over.');
                                return;
                              }
                              void runScorerAction(
                                () =>
                                  startSuperOverRound({
                                    tournamentId: activeTournament.id,
                                    match: selectedMatch,
                                    superOverNumber: nextNum,
                                    firstBattingFranchiseId: firstBat,
                                    secondBattingFranchiseId: secondBat,
                                    striker1Id: r1[0].id,
                                    nonStriker1Id: r1[1].id,
                                    bowler1Id: r2[0].id,
                                    actor: profile,
                                  }).then(() => undefined),
                                `Super Over #${nextNum} Innings 1 started!`
                              );
                            }}
                            className="gold-metallic-btn min-h-[40px] rounded-lg px-4 font-bold disabled:opacity-40"
                          >
                            Launch Super Over #{(latestSuperOver?.superOverNumber ?? 0) + 1}
                          </button>
                        )}

                        {latestSuperOver && latestSuperOver.status === 'active' && (
                          <div className="flex flex-wrap items-center gap-3">
                            <span>
                              SO #{latestSuperOver.superOverNumber}: {latestSuperOver.innings1Runs}/
                              {latestSuperOver.innings1Wickets} vs {latestSuperOver.innings2Runs}/
                              {latestSuperOver.innings2Wickets}
                            </span>
                            {!matchInnings.some(
                              (i) =>
                                i.isSuperOver &&
                                i.superOverNumber === latestSuperOver.superOverNumber &&
                                i.inningsNumber === 2
                            ) && (
                              <button
                                type="button"
                                disabled={busy || !canSyncRemote}
                                onClick={() => {
                                  const r2 = getTeamRoster(
                                    latestSuperOver.secondBattingFranchiseId
                                  );
                                  const r1 = getTeamRoster(latestSuperOver.firstBattingFranchiseId);
                                  void runScorerAction(
                                    () =>
                                      startSuperOverChaseInnings({
                                        tournamentId: activeTournament.id,
                                        match: selectedMatch,
                                        superOver: latestSuperOver,
                                        striker2Id: r2[0]?.id ?? '',
                                        nonStriker2Id: r2[1]?.id ?? '',
                                        bowler2Id: r1[0]?.id ?? '',
                                        actor: profile,
                                      }).then(() => undefined),
                                    `Started Super Over #${latestSuperOver.superOverNumber} Chase!`
                                  );
                                }}
                                className="min-h-[40px] rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/20 px-3 font-semibold text-[#F4D576]"
                              >
                                Start Super Over Chase
                              </button>
                            )}

                            {isChiefScorer && (
                              <button
                                type="button"
                                disabled={busy || !canSyncRemote}
                                onClick={() =>
                                  void runScorerAction(
                                    () =>
                                      finalizeSuperOverWithResult({
                                        tournament: activeTournament,
                                        match: selectedMatch,
                                        superOver: latestSuperOver,
                                        franchises,
                                        allMatches: activeMatchesSource,
                                        players: effectivePlayers,
                                        inningsByMatch,
                                        ballsByMatch,
                                        playerOfMatchId: playerOfMatchId || null,
                                        actor: profile,
                                      }).then((res) => setNotice(res.summary)),
                                    undefined
                                  )
                                }
                                className="min-h-[40px] rounded-lg bg-emerald-500 px-3.5 font-bold text-[#050A14]"
                              >
                                Evaluate Super Over Result
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                </GlassPanel>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
