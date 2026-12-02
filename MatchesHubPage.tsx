/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Clock,
  Eye,
  Layers,
  MapPin,
  Play,
  Plus,
  Search,
  Shield,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  addPlayerToIndependentTeam,
  createIndependentTeam,
  createStandaloneMatch,
  deleteIndependentTeam,
  deleteStandaloneMatch,
  removePlayerFromIndependentTeam,
  subscribeCollection,
  subscribeIndependentTeams,
  subscribePublishedStandaloneMatches,
  subscribePublishedTournaments,
} from '../services/rtdb';
import type {
  BattingStyle,
  BowlingStyle,
  IndependentTeam,
  IndependentTeamPlayer,
  Match,
  MatchType,
  Player,
  PlayerRole,
  Tournament,
} from '../types/pitchpro';
import { DeveloperCredit } from '../components/ui/DeveloperCredit';
import { formatRoleLabel } from '../components/ui/BroadcastPrimitives';

export const MatchesHubPage: React.FC = () => {
  const { profile } = useAuth();
  const navigate = useNavigate();

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [tournamentMatchesByTid, setTournamentMatchesByTid] = useState<Record<string, Match[]>>({});
  const [standaloneMatches, setStandaloneMatches] = useState<Match[]>([]);
  const [independentTeams, setIndependentTeams] = useState<IndependentTeam[]>([]);
  const [tournamentPlayers, setTournamentPlayers] = useState<Player[]>([]);

  const [activeTab, setActiveTab] = useState<
    'all' | 'tournament' | 'test' | 'friendly' | 'practice' | 'teams'
  >('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [showCreateMatchModal, setShowCreateMatchModal] = useState(false);
  const [showCreateTeamModal, setShowCreateTeamModal] = useState(false);
  const [managingTeamId, setManagingTeamId] = useState<string | null>(null);
  const [confirmDeleteMatchId, setConfirmDeleteMatchId] = useState<string | null>(null);
  const [confirmDeleteTeamId, setConfirmDeleteTeamId] = useState<string | null>(null);

  // New Standalone Match Form State
  const [newMatchType, setNewMatchType] = useState<MatchType>('friendly');
  const [homeSelectId, setHomeSelectId] = useState<string>('custom');
  const [awaySelectId, setAwaySelectId] = useState<string>('custom');
  const [homeTeamName, setHomeTeamName] = useState('');
  const [homeTeamCode, setHomeTeamCode] = useState('');
  const [awayTeamName, setAwayTeamName] = useState('');
  const [awayTeamCode, setAwayTeamCode] = useState('');
  const [venue, setVenue] = useState('Central Stadium');
  const [playingTeamSize, setPlayingTeamSize] = useState(11);
  const [oversPerInnings, setOversPerInnings] = useState(20);
  const [scheduledDate, setScheduledDate] = useState(new Date().toISOString().slice(0, 10));
  const [includeInStats, setIncludeInStats] = useState(false);
  // Test configuration inside modal
  const [testDays, setTestDays] = useState(5);
  const [testInningsPerTeam, setTestInningsPerTeam] = useState<1 | 2>(2);
  const [testOversPerDay, setTestOversPerDay] = useState(90);
  const [testFollowOnEnabled, setTestFollowOnEnabled] = useState(true);
  const [testFollowOnMargin, setTestFollowOnMargin] = useState(200);
  const [testAllowDeclaration, setTestAllowDeclaration] = useState(true);
  const [testNewBallOvers, setTestNewBallOvers] = useState(80);

  // New Independent Team Form State
  const [teamName, setTeamName] = useState('');
  const [teamShortCode, setTeamShortCode] = useState('');
  const [teamCity, setTeamCity] = useState('');
  const [teamCategory, setTeamCategory] = useState<'test' | 'friendly' | 'practice'>('friendly');
  const [teamPrimaryColor, setTeamPrimaryColor] = useState('#D4AF37');
  const [teamSecondaryColor, setTeamSecondaryColor] = useState('#0B162C');

  // Roster Player Modal Form State
  const [rosterName, setRosterName] = useState('');
  const [rosterRole, setRosterRole] = useState<PlayerRole>('batter');
  const [rosterBat, setRosterBat] = useState<BattingStyle>('right_hand');
  const [rosterBowl, setRosterBowl] = useState<BowlingStyle>('none');
  const [importTournamentId, setImportTournamentId] = useState('');
  const [importPlayerId, setImportPlayerId] = useState('');

  const isAdminOrChief =
    profile?.role === 'admin' ||
    (profile?.role === 'scorer' && profile.scorerTier === 'chief_scorer');
  const canScore = Boolean(
    profile && profile.status === 'active' && (profile.role === 'admin' || profile.role === 'scorer')
  );
  const isAuthenticatedOfficial = Boolean(
    profile && profile.role !== 'public_viewer' && profile.status === 'active'
  );

  useEffect(() => {
    const unsubTournaments = subscribePublishedTournaments(isAuthenticatedOfficial, (list) => {
      setTournaments(list);
      if (list.length > 0 && !importTournamentId) {
        setImportTournamentId(list[0].id);
      }
    });
    const unsubMatches = subscribePublishedStandaloneMatches(canScore, setStandaloneMatches);
    const unsubTeams = subscribeIndependentTeams(setIndependentTeams);

    return () => {
      unsubTournaments();
      unsubMatches();
      unsubTeams();
    };
  }, [isAuthenticatedOfficial, canScore, importTournamentId]);

  useEffect(() => {
    if (tournaments.length === 0) {
      setTournamentMatchesByTid({});
      return;
    }
    const unsubs = tournaments.map((tr) =>
      subscribeCollection<Match>(`matches/${tr.id}`, (list) => {
        setTournamentMatchesByTid((prev) => ({ ...prev, [tr.id]: list }));
      })
    );
    return () => unsubs.forEach((u) => u());
  }, [tournaments]);

  useEffect(() => {
    if (!importTournamentId) {
      setTournamentPlayers([]);
      return;
    }
    const unsub = subscribeCollection<Player>(`players/${importTournamentId}`, setTournamentPlayers);
    return () => unsub();
  }, [importTournamentId]);

  const managingTeam = useMemo(
    () => independentTeams.find((t) => t.id === managingTeamId) ?? null,
    [independentTeams, managingTeamId]
  );

  const tournamentById = useMemo(
    () => new Map(tournaments.map((t) => [t.id, t])),
    [tournaments]
  );

  const allCombinedMatches = useMemo(() => {
    const tMatches = Object.values(tournamentMatchesByTid)
      .flat()
      .map((m) => ({ ...m, isStandalone: false }));
    return [...standaloneMatches, ...tMatches].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }, [standaloneMatches, tournamentMatchesByTid]);

  const handleCreateMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !isAdminOrChief) return;

    const chosenHomeTeam = independentTeams.find((t) => t.id === homeSelectId);
    const chosenAwayTeam = independentTeams.find((t) => t.id === awaySelectId);
    const finalHomeName = chosenHomeTeam ? chosenHomeTeam.name : homeTeamName.trim();
    const finalHomeCode = chosenHomeTeam
      ? chosenHomeTeam.shortCode
      : (homeTeamCode || homeTeamName.slice(0, 3)).toUpperCase();
    const finalAwayName = chosenAwayTeam ? chosenAwayTeam.name : awayTeamName.trim();
    const finalAwayCode = chosenAwayTeam
      ? chosenAwayTeam.shortCode
      : (awayTeamCode || awayTeamName.slice(0, 3)).toUpperCase();

    if (!finalHomeName || !finalAwayName) {
      setError('Enter or select both Home and Away teams.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const matchId = `match_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      let homeId = chosenHomeTeam?.id ?? `team_${Date.now()}_h`;
      let awayId = chosenAwayTeam?.id ?? `team_${Date.now()}_a`;

      // Automatically register custom standalone teams into /independentTeams so scorers can manage rosters immediately
      if (!chosenHomeTeam) {
        const autoHome: IndependentTeam = {
          id: homeId,
          name: finalHomeName,
          shortCode: finalHomeCode || 'HOM',
          city: venue.trim() || 'Home Ground',
          primaryColor: '#D4AF37',
          secondaryColor: '#0B162C',
          teamCategory: newMatchType === 'test' ? 'test' : newMatchType === 'practice' ? 'practice' : 'friendly',
          players: {},
          createdByUid: profile.uid,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        await createIndependentTeam(homeId, autoHome, profile);
      }

      if (!chosenAwayTeam) {
        const autoAway: IndependentTeam = {
          id: awayId,
          name: finalAwayName,
          shortCode: finalAwayCode || 'AWY',
          city: venue.trim() || 'Away Ground',
          primaryColor: '#38BDF8',
          secondaryColor: '#0B162C',
          teamCategory: newMatchType === 'test' ? 'test' : newMatchType === 'practice' ? 'practice' : 'friendly',
          players: {},
          createdByUid: profile.uid,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        await createIndependentTeam(awayId, autoAway, profile);
      }

      const newMatch: Match = {
        id: matchId,
        tournamentId: '__standalone__',
        matchType: newMatchType,
        isStandalone: true,
        isPublished: true,
        matchNumber: standaloneMatches.length + 1,
        stage: 'league',
        matchLabel: `${newMatchType.toUpperCase()} Match`,
        homeFranchiseId: homeId,
        awayFranchiseId: awayId,
        homeTeamName: finalHomeName,
        homeTeamShortCode: finalHomeCode || 'HOM',
        awayTeamName: finalAwayName,
        awayTeamShortCode: finalAwayCode || 'AWY',
        homeTeamSource: 'independent',
        awayTeamSource: 'independent',
        venue: venue.trim() || 'Main Ground',
        scheduledDate,
        scheduledAt: `${scheduledDate} 14:30`,
        oversPerInnings: newMatchType === 'test' ? testOversPerDay : oversPerInnings,
        playingTeamSize,
        status: 'scheduled',
        assignedScorerUids: { [profile.uid]: true },
        chiefScorerUid: profile.uid,
        isScorecardLocked: false,
        currentInningsNumber: 1,
        practiceConfig:
          newMatchType === 'practice' ? { includeInOverallStats: includeInStats } : null,
        testConfig:
          newMatchType === 'test'
            ? {
                durationDays: testDays,
                inningsPerTeam: testInningsPerTeam,
                oversPerDay: testOversPerDay,
                followOnEnabled: testFollowOnEnabled,
                followOnMarginRuns: testFollowOnMargin,
                allowDeclaration: testAllowDeclaration,
                newBallAfterOvers: testNewBallOvers,
                drawOnTimeExpiry: true,
              }
            : null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      await createStandaloneMatch(matchId, newMatch, profile);
      setShowCreateMatchModal(false);
      setHomeSelectId('custom');
      setAwaySelectId('custom');
      setHomeTeamName('');
      setHomeTeamCode('');
      setAwayTeamName('');
      setAwayTeamCode('');
      setNotice(`Scheduled standalone ${newMatchType} match (${finalHomeCode} vs ${finalAwayCode}).`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create match.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !isAdminOrChief) return;
    if (!teamName.trim() || !teamShortCode.trim()) return;

    setBusy(true);
    setError(null);
    try {
      const teamId = `team_${Date.now()}`;
      const newTeam: IndependentTeam = {
        id: teamId,
        name: teamName.trim(),
        shortCode: teamShortCode.trim().toUpperCase(),
        city: teamCity.trim() || 'City',
        primaryColor: teamPrimaryColor,
        secondaryColor: teamSecondaryColor,
        teamCategory,
        players: {},
        createdByUid: profile.uid,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      await createIndependentTeam(teamId, newTeam, profile);
      setShowCreateTeamModal(false);
      setTeamName('');
      setTeamShortCode('');
      setTeamCity('');
      setManagingTeamId(teamId);
      setNotice(`Created independent team "${newTeam.name}". Add players to its roster below.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create team.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCustomPlayerToTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !managingTeam || !rosterName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const pId = `ind_p_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
      const entry: IndependentTeamPlayer = {
        id: pId,
        fullName: rosterName.trim(),
        role: rosterRole,
        battingStyle: rosterBat,
        bowlingStyle: rosterBowl,
      };
      await addPlayerToIndependentTeam(managingTeam.id, entry, profile);
      setRosterName('');
      setNotice(`Added ${entry.fullName} to ${managingTeam.shortCode} roster.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add player.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportRegisteredPlayer = async () => {
    if (!profile || !managingTeam || !importPlayerId) return;
    const picked = tournamentPlayers.find((p) => p.id === importPlayerId);
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      const entry: IndependentTeamPlayer = {
        id: picked.id,
        sourcePlayerId: picked.id,
        sourceTournamentId: importTournamentId,
        fullName: picked.fullName,
        role: picked.role,
        battingStyle: picked.battingStyle,
        bowlingStyle: picked.bowlingStyle,
      };
      await addPlayerToIndependentTeam(managingTeam.id, entry, profile);
      setImportPlayerId('');
      setNotice(
        `Linked ${picked.fullName} to ${managingTeam.shortCode} without altering tournament franchise or auction status.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import registered player.');
    } finally {
      setBusy(false);
    }
  };

  const handleAutoPopulateSquad = async (team: IndependentTeam) => {
    if (!profile) return;
    setBusy(true);
    setError(null);
    try {
      const existingCount = Object.keys(team.players || {}).length;
      const target = Math.max(11, playingTeamSize);
      for (let i = existingCount + 1; i <= target; i += 1) {
        const pId = `ind_p_${team.id}_${i}_${Date.now()}`;
        await addPlayerToIndependentTeam(
          team.id,
          {
            id: pId,
            fullName: `${team.shortCode} Player ${i}`,
            role: i <= 5 ? 'batter' : i <= 7 ? 'all_rounder' : i === 8 ? 'wicket_keeper' : 'bowler',
            battingStyle: 'right_hand',
            bowlingStyle: i >= 6 ? 'right_arm_medium' : 'none',
          },
          profile
        );
      }
      setNotice(`Auto-filled ${team.shortCode} roster up to ${target} players.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to populate squad.');
    } finally {
      setBusy(false);
    }
  };

  const filteredMatches = allCombinedMatches.filter((m) => {
    const effType: MatchType = m.matchType ?? 'tournament';
    if (activeTab === 'tournament' && effType !== 'tournament') return false;
    if (activeTab === 'test' && effType !== 'test') return false;
    if (activeTab === 'friendly' && effType !== 'friendly') return false;
    if (activeTab === 'practice' && effType !== 'practice') return false;

    if (statusFilter !== 'all' && m.status !== statusFilter) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const tName = tournamentById.get(m.tournamentId)?.name ?? '';
      const matchText = `${m.homeTeamName ?? m.homeFranchiseId} ${m.awayTeamName ?? m.awayFranchiseId} ${m.venue} ${effType} ${tName}`.toLowerCase();
      if (!matchText.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-8">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-3xl border border-[#D4AF37]/30 bg-gradient-to-r from-[#0E1B38] via-[#091224] to-[#040914] p-6 shadow-2xl sm:p-8">
        <div
          aria-hidden="true"
          className="absolute -right-16 -top-16 h-64 w-64 rounded-full bg-[#D4AF37]/10 blur-[100px]"
        />
        <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#D4AF37]/45 bg-[#D4AF37]/10 px-3 py-1 text-xs font-semibold text-[#F4D576]">
              <Trophy className="h-3.5 w-3.5" />
              <span>Unified Match Hub &amp; Standalone Arena</span>
            </div>
            <h1 className="mt-3 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Match Management &amp; <span className="gold-metallic-text">Fixtures Centre</span>
            </h1>
            <p className="mt-1 text-sm text-slate-300">
              Launch live ball-by-ball scoring or inspect live scorecards across Tournament, Test, Friendly, and Practice matches.
            </p>
          </div>

          {isAdminOrChief && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setShowCreateMatchModal(true)}
                className="gold-metallic-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold shadow-lg transition"
              >
                <Plus className="h-4 w-4" />
                <span>Create Standalone Match</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCreateTeamModal(true)}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/15 bg-white/[0.05] px-4 py-2 text-xs font-semibold text-white hover:bg-white/10 transition"
              >
                <Users className="h-4 w-4 text-[#D4AF37]" />
                <span>New Independent Team</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="p-1 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-4 py-3 text-xs text-[#F4D576]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="p-1 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Tabs & Filters */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-4 sm:border-0 sm:pb-0">
          {(
            [
              ['all', `All Matches (${allCombinedMatches.length})`],
              ['tournament', 'Tournament'],
              ['test', 'Test Matches'],
              ['friendly', 'Friendly'],
              ['practice', 'Practice'],
              ['teams', `Independent Teams (${independentTeams.length})`],
            ] as const
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              onClick={() => setActiveTab(tabKey)}
              className={`min-h-[38px] rounded-xl px-4 py-2 text-xs font-semibold transition ${
                activeTab === tabKey
                  ? 'bg-[#D4AF37] text-[#050A14] shadow-md'
                  : 'border border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <div className="relative flex-1 sm:w-64">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search matches or venues..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-[38px] rounded-xl border border-white/15 bg-white/[0.04] py-2 pl-9 pr-4 text-xs text-white placeholder-slate-400 focus:border-[#D4AF37] focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter matches by status"
            className="min-h-[38px] rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
          >
            <option value="all" className="bg-[#060D1A]">
              All Status
            </option>
            <option value="live" className="bg-[#060D1A]">
              Live
            </option>
            <option value="scheduled" className="bg-[#060D1A]">
              Scheduled
            </option>
            <option value="innings_break" className="bg-[#060D1A]">
              Innings Break
            </option>
            <option value="paused" className="bg-[#060D1A]">
              Paused
            </option>
            <option value="completed" className="bg-[#060D1A]">
              Completed
            </option>
          </select>
        </div>
      </div>

      {/* Main Content Area */}
      {activeTab === 'teams' ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {independentTeams.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-white/10 bg-white/[0.02] p-12 text-center text-slate-400">
              <Users className="mx-auto h-10 w-10 text-slate-500 mb-3" />
              <p className="text-sm font-medium">No independent teams created yet.</p>
              <p className="text-xs text-slate-500 mt-1">
                Independent teams live in /independentTeams and never touch franchise purses or tournament auctions.
              </p>
            </div>
          ) : (
            independentTeams.map((team) => {
              const rosterList = Object.values(team.players || {});
              return (
                <div
                  key={team.id}
                  className="group relative overflow-hidden rounded-2xl border border-white/10 bg-[#0A1428] p-5 shadow-lg transition hover:border-[#D4AF37]/40 space-y-4"
                >
                  <div
                    className="absolute left-0 top-0 h-full w-1.5"
                    style={{ backgroundColor: team.primaryColor || '#D4AF37' }}
                  />
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="inline-block rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#F4D576]">
                        {team.teamCategory}
                      </span>
                      <h3 className="mt-2 font-display text-lg font-bold text-white">{team.name}</h3>
                      <p className="text-xs text-slate-400">
                        {team.city} ({team.shortCode})
                      </p>
                    </div>
                    {isAdminOrChief && (
                      <div className="flex items-center gap-1">
                        {confirmDeleteTeamId === team.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                if (!profile) return;
                                setBusy(true);
                                try {
                                  await deleteIndependentTeam(team.id, profile);
                                  setConfirmDeleteTeamId(null);
                                  setNotice(`Deleted team ${team.name}.`);
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="rounded-lg bg-rose-500 px-2 py-1 text-[10px] font-bold text-white"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTeamId(null)}
                              className="rounded-lg border border-white/15 px-2 py-1 text-[10px] text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTeamId(team.id)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400 transition"
                            title="Delete independent team"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-white/10 flex items-center justify-between text-xs text-slate-300">
                    <span>Squad Roster: {rosterList.length} players</span>
                    {isAdminOrChief && (
                      <button
                        type="button"
                        onClick={() => setManagingTeamId(team.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-3 py-1.5 text-[11px] font-semibold text-[#F4D576] hover:bg-[#D4AF37]/25"
                      >
                        <UserPlus className="h-3.5 w-3.5" /> Manage Squad
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredMatches.length === 0 ? (
            <div className="col-span-full rounded-2xl border border-white/10 bg-white/[0.02] p-12 text-center text-slate-400">
              <Calendar className="mx-auto h-10 w-10 text-slate-500 mb-3" />
              <p className="text-sm font-medium">No matches found matching your filters.</p>
              <p className="text-xs text-slate-500 mt-1">
                Use Create Standalone Match above to schedule Test, Friendly, or Practice matches.
              </p>
            </div>
          ) : (
            filteredMatches.map((m) => {
              const standalone = Boolean(m.isStandalone) || m.tournamentId === '__standalone__';
              const scorerHref = standalone
                ? `/scorer?matchId=${m.id}&scope=standalone`
                : `/scorer?tournamentId=${m.tournamentId}&matchId=${m.id}`;
              const liveHref = standalone
                ? `/live?matchId=${m.id}&scope=standalone`
                : `/live?tournamentId=${m.tournamentId}&matchId=${m.id}`;
              const tourneyName = !standalone ? tournamentById.get(m.tournamentId)?.shortName : null;

              return (
                <div
                  key={`${m.tournamentId}_${m.id}`}
                  className="group relative overflow-hidden rounded-2xl border border-white/10 bg-[#0A1428] p-5 shadow-lg transition hover:border-[#D4AF37]/40 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#F4D576]">
                        <Layers className="h-3 w-3" />
                        {m.matchType || 'tournament'}
                        {tourneyName ? ` (${tourneyName})` : ''} · {m.playingTeamSize || 11}-a-side
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          m.status === 'live'
                            ? 'bg-emerald-500/20 text-emerald-400 animate-pulse'
                            : m.status === 'completed'
                              ? 'bg-blue-500/20 text-blue-400'
                              : m.status === 'paused'
                                ? 'bg-amber-500/20 text-amber-400'
                                : 'bg-slate-500/20 text-slate-300'
                        }`}
                      >
                        {formatRoleLabel(m.status)}
                      </span>
                    </div>

                    <div className="mt-4 flex items-center justify-between text-center">
                      <div className="flex-1 min-w-0">
                        <p className="font-display text-base font-bold text-white truncate">
                          {m.homeTeamName || m.homeFranchiseId}
                        </p>
                        <p className="text-xs text-slate-400">
                          ({m.homeTeamShortCode || 'HOME'})
                        </p>
                      </div>
                      <div className="px-3 font-display text-xs font-bold text-[#F4D576]">VS</div>
                      <div className="flex-1 min-w-0">
                        <p className="font-display text-base font-bold text-white truncate">
                          {m.awayTeamName || m.awayFranchiseId}
                        </p>
                        <p className="text-xs text-slate-400">
                          ({m.awayTeamShortCode || 'AWAY'})
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 space-y-1.5 text-xs text-slate-400 border-t border-white/10 pt-3">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-[#D4AF37]" />
                        <span className="truncate">{m.venue}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-slate-500" />
                        <span>
                          {m.scheduledDate || m.scheduledAt || 'Today'} ·{' '}
                          {m.matchType === 'test' && m.testConfig
                            ? `${m.testConfig.durationDays}-Day Test (${m.testConfig.oversPerDay} ov/day)`
                            : `${m.oversPerInnings || 20} Overs`}
                        </span>
                      </div>
                      {m.resultSummary && (
                        <p className="mt-2 rounded-lg bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                          {m.resultSummary}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center gap-2 pt-3 border-t border-white/10">
                    {canScore && (
                      <button
                        type="button"
                        onClick={() => navigate(scorerHref)}
                        className="gold-metallic-btn flex-1 inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition whitespace-nowrap"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Score Match</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => navigate(liveHref)}
                      className={`${
                        canScore ? '' : 'flex-1'
                      } inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10 transition whitespace-nowrap`}
                    >
                      <Eye className="h-3.5 w-3.5 text-[#D4AF37]" />
                      <span>Live Scorecard</span>
                    </button>

                    {isAdminOrChief && standalone && (
                      confirmDeleteMatchId === m.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              if (!profile) return;
                              setBusy(true);
                              try {
                                await deleteStandaloneMatch(m.id, profile);
                                setConfirmDeleteMatchId(null);
                                setNotice(`Deleted standalone match #${m.matchNumber}.`);
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="rounded-lg bg-rose-500 px-2 py-1.5 text-[10px] font-bold text-white"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteMatchId(null)}
                            className="rounded-lg border border-white/15 px-2 py-1.5 text-[10px] text-slate-300"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteMatchId(m.id)}
                          className="rounded-xl border border-white/10 bg-white/[0.04] p-2 text-slate-400 hover:bg-rose-500/20 hover:text-rose-400 transition"
                          title="Delete standalone match"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Manage Independent Team Squad Modal */}
      {managingTeam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl border border-[#D4AF37]/35 bg-[#060D1A] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="font-display text-xl font-bold text-white">
                  {managingTeam.name} ({managingTeam.shortCode}) — Squad Roster
                </h3>
                <p className="text-xs text-slate-400">
                  Independent team roster ({Object.keys(managingTeam.players || {}).length} players). Isolated from tournament franchises and auction purses.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManagingTeamId(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Add Custom Player */}
            <form
              onSubmit={handleAddCustomPlayerToTeam}
              className="rounded-2xl border border-white/10 bg-[#0A1428] p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#F4D576]">Add Player to Roster</p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleAutoPopulateSquad(managingTeam)}
                  className="rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-2.5 py-1 text-[11px] font-semibold text-[#F4D576] hover:bg-[#D4AF37]/20"
                >
                  + Auto-Fill Default Squad
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4 text-xs">
                <input
                  type="text"
                  required
                  placeholder="Player Full Name"
                  value={rosterName}
                  onChange={(e) => setRosterName(e.target.value)}
                  className="sm:col-span-2 min-h-[38px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-white"
                />
                <select
                  value={rosterRole}
                  onChange={(e) => setRosterRole(e.target.value as PlayerRole)}
                  className="min-h-[38px] rounded-xl border border-white/15 bg-[#050A14] px-2 text-white"
                >
                  <option value="batter">Batter</option>
                  <option value="bowler">Bowler</option>
                  <option value="all_rounder">All-Rounder</option>
                  <option value="wicket_keeper">Wicket-Keeper</option>
                </select>
                <button
                  type="submit"
                  disabled={busy}
                  className="gold-metallic-btn min-h-[38px] rounded-xl px-4 font-semibold"
                >
                  Add Player
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <select
                  value={rosterBat}
                  onChange={(e) => setRosterBat(e.target.value as BattingStyle)}
                  className="min-h-[36px] rounded-xl border border-white/15 bg-[#050A14] px-2 text-white"
                >
                  <option value="right_hand">Right-Hand Bat</option>
                  <option value="left_hand">Left-Hand Bat</option>
                </select>
                <select
                  value={rosterBowl}
                  onChange={(e) => setRosterBowl(e.target.value as BowlingStyle)}
                  className="min-h-[36px] rounded-xl border border-white/15 bg-[#050A14] px-2 text-white"
                >
                  <option value="none">Non-Bowler</option>
                  <option value="right_arm_fast">Right-Arm Fast</option>
                  <option value="right_arm_medium">Right-Arm Medium</option>
                  <option value="right_arm_spin">Right-Arm Spin</option>
                  <option value="left_arm_fast">Left-Arm Fast</option>
                  <option value="left_arm_medium">Left-Arm Medium</option>
                  <option value="left_arm_spin">Left-Arm Spin</option>
                </select>
              </div>
            </form>

            {/* Optional Link from Registered Player Pool */}
            {tournaments.length > 0 && (
              <div className="rounded-2xl border border-white/10 bg-[#0A1428] p-4 space-y-2.5 text-xs">
                <p className="font-semibold text-slate-200">
                  Or Select Registered Tournament Player (Preserves Franchise &amp; Auction Status)
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select
                    value={importTournamentId}
                    onChange={(e) => setImportTournamentId(e.target.value)}
                    className="min-h-[38px] rounded-xl border border-white/15 bg-[#050A14] px-2 text-white"
                  >
                    {tournaments.map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        {tr.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={importPlayerId}
                    onChange={(e) => setImportPlayerId(e.target.value)}
                    className="min-h-[38px] rounded-xl border border-white/15 bg-[#050A14] px-2 text-white"
                  >
                    <option value="">-- Pick Registered Player --</option>
                    {tournamentPlayers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.fullName} ({formatRoleLabel(p.role)})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || !importPlayerId}
                    onClick={() => void handleImportRegisteredPlayer()}
                    className="rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 min-h-[38px] px-3 font-semibold text-[#F4D576] disabled:opacity-40"
                  >
                    Link to Roster
                  </button>
                </div>
              </div>
            )}

            {/* Current Players List */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-300">
                Current Players ({Object.keys(managingTeam.players || {}).length})
              </p>
              {Object.values(managingTeam.players || {}).length === 0 ? (
                <p className="text-xs text-slate-500 italic">
                  No players added yet. Add players above or use Auto-Fill Default Squad.
                </p>
              ) : (
                <div className="max-h-60 overflow-y-auto divide-y divide-white/10 rounded-xl border border-white/10 bg-[#050A14]">
                  {Object.values(managingTeam.players || {}).map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-white">{p.fullName}</p>
                        <p className="text-[11px] text-slate-400">
                          {formatRoleLabel(p.role)} · {formatRoleLabel(p.battingStyle)} ·{' '}
                          {formatRoleLabel(p.bowlingStyle)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (!profile) return;
                          void removePlayerFromIndependentTeam(
                            managingTeam.id,
                            p.id,
                            p.fullName,
                            profile
                          );
                        }}
                        className="rounded-lg px-2 py-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create Standalone Match Modal */}
      {showCreateMatchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-3xl border border-[#D4AF37]/35 bg-[#060D1A] p-6 shadow-2xl">
            <h3 className="font-display text-xl font-bold text-white">Schedule Standalone Match</h3>
            <p className="mt-1 text-xs text-slate-400">
              Create a Test, Friendly, or Practice match independent of any tournament.
            </p>

            <form onSubmit={handleCreateMatch} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300">Match Type</label>
                <select
                  value={newMatchType}
                  onChange={(e) => {
                    const mt = e.target.value as MatchType;
                    setNewMatchType(mt);
                    if (mt === 'test') setOversPerInnings(90);
                    else if (oversPerInnings > 50) setOversPerInnings(20);
                  }}
                  aria-label="Match Type"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                >
                  <option value="friendly" className="bg-[#060D1A]">
                    Friendly Match
                  </option>
                  <option value="test" className="bg-[#060D1A]">
                    Test Match (Multi-Innings)
                  </option>
                  <option value="practice" className="bg-[#060D1A]">
                    Practice Match
                  </option>
                </select>
              </div>

              {/* Home Team Selection / Entry */}
              <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-2.5">
                <label className="block text-xs font-medium text-[#F4D576]">
                  Home Team (Pick Existing Independent Team or Enter Custom)
                </label>
                <select
                  value={homeSelectId}
                  onChange={(e) => setHomeSelectId(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-[#050A14] px-3 py-2 text-xs text-white"
                >
                  <option value="custom">+ Create Custom Home Team</option>
                  {independentTeams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.shortCode}) — {Object.keys(t.players || {}).length} players
                    </option>
                  ))}
                </select>
                {homeSelectId === 'custom' && (
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      placeholder="Home Team Name (e.g. Mumbai XI)"
                      value={homeTeamName}
                      onChange={(e) => setHomeTeamName(e.target.value)}
                      className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#D4AF37] focus:outline-none"
                    />
                    <input
                      type="text"
                      maxLength={4}
                      placeholder="Code (e.g. MUM)"
                      value={homeTeamCode}
                      onChange={(e) => setHomeTeamCode(e.target.value)}
                      className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#D4AF37] focus:outline-none uppercase"
                    />
                  </div>
                )}
              </div>

              {/* Away Team Selection / Entry */}
              <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-2.5">
                <label className="block text-xs font-medium text-[#F4D576]">
                  Away Team (Pick Existing Independent Team or Enter Custom)
                </label>
                <select
                  value={awaySelectId}
                  onChange={(e) => setAwaySelectId(e.target.value)}
                  className="w-full rounded-xl border border-white/15 bg-[#050A14] px-3 py-2 text-xs text-white"
                >
                  <option value="custom">+ Create Custom Away Team</option>
                  {independentTeams
                    .filter((t) => t.id !== homeSelectId)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.shortCode}) — {Object.keys(t.players || {}).length} players
                      </option>
                    ))}
                </select>
                {awaySelectId === 'custom' && (
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      placeholder="Away Team Name (e.g. Sydney XI)"
                      value={awayTeamName}
                      onChange={(e) => setAwayTeamName(e.target.value)}
                      className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#D4AF37] focus:outline-none"
                    />
                    <input
                      type="text"
                      maxLength={4}
                      placeholder="Code (e.g. SYD)"
                      value={awayTeamCode}
                      onChange={(e) => setAwayTeamCode(e.target.value)}
                      className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#D4AF37] focus:outline-none uppercase"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300">
                    Playing Team Size
                  </label>
                  <select
                    value={playingTeamSize}
                    onChange={(e) => setPlayingTeamSize(Number(e.target.value))}
                    aria-label="Playing Team Size"
                    className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                  >
                    {[6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((sz) => (
                      <option key={sz} value={sz} className="bg-[#060D1A]">
                        {sz}-a-side
                      </option>
                    ))}
                  </select>
                </div>
                {newMatchType !== 'test' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-300">
                      Overs per Innings
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={oversPerInnings}
                      onChange={(e) => setOversPerInnings(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-300">
                      Duration (Days)
                    </label>
                    <select
                      value={testDays}
                      onChange={(e) => setTestDays(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white"
                    >
                      {[1, 2, 3, 4, 5].map((d) => (
                        <option key={d} value={d} className="bg-[#060D1A]">
                          {d} Day{d === 1 ? '' : 's'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {newMatchType === 'test' && (
                <div className="rounded-xl border border-[#D4AF37]/30 bg-[#0B162C]/70 p-3 space-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-[#F4D576]">
                    <Shield className="h-3.5 w-3.5" /> Test Match Configuration
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <label className="block text-slate-300">
                      Innings / Team
                      <select
                        value={testInningsPerTeam}
                        onChange={(e) =>
                          setTestInningsPerTeam(Number(e.target.value) === 1 ? 1 : 2)
                        }
                        className="mt-1 w-full rounded-lg border border-white/15 bg-[#050A14] px-2 py-1.5 text-white"
                      >
                        <option value={2}>2 Innings</option>
                        <option value={1}>1 Innings</option>
                      </select>
                    </label>
                    <label className="block text-slate-300">
                      Overs / Day
                      <input
                        type="number"
                        min={10}
                        max={150}
                        value={testOversPerDay}
                        onChange={(e) => setTestOversPerDay(Number(e.target.value))}
                        className="mt-1 w-full rounded-lg border border-white/15 bg-[#050A14] px-2 py-1.5 text-white"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Follow-On Margin
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={testFollowOnMargin}
                        onChange={(e) => setTestFollowOnMargin(Number(e.target.value))}
                        className="mt-1 w-full rounded-lg border border-white/15 bg-[#050A14] px-2 py-1.5 text-white"
                      />
                    </label>
                    <label className="block text-slate-300">
                      New Ball (Overs)
                      <input
                        type="number"
                        min={10}
                        max={150}
                        value={testNewBallOvers}
                        onChange={(e) => setTestNewBallOvers(Number(e.target.value))}
                        className="mt-1 w-full rounded-lg border border-white/15 bg-[#050A14] px-2 py-1.5 text-white"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-4 pt-1">
                    <label className="flex items-center gap-2 text-slate-200">
                      <input
                        type="checkbox"
                        checked={testAllowDeclaration}
                        onChange={(e) => setTestAllowDeclaration(e.target.checked)}
                        className="accent-[#D4AF37]"
                      />
                      Allow Declaration
                    </label>
                    <label className="flex items-center gap-2 text-slate-200">
                      <input
                        type="checkbox"
                        checked={testFollowOnEnabled}
                        onChange={(e) => setTestFollowOnEnabled(e.target.checked)}
                        className="accent-[#D4AF37]"
                      />
                      Enable Follow-On
                    </label>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300">Venue</label>
                  <input
                    type="text"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300">Date</label>
                  <input
                    type="date"
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>

              {newMatchType === 'practice' && (
                <label className="flex items-center gap-2 pt-1 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeInStats}
                    onChange={(e) => setIncludeInStats(e.target.checked)}
                    className="rounded border-white/20 bg-white/5 text-[#D4AF37] focus:ring-0"
                  />
                  <span>Include in Overall Player Career Stats aggregation</span>
                </label>
              )}

              <div className="mt-6 flex items-center justify-end gap-3 pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setShowCreateMatchModal(false)}
                  className="rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/5 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="gold-metallic-btn rounded-xl px-5 py-2 text-xs font-semibold shadow-md transition disabled:opacity-50"
                >
                  Schedule Match
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Independent Team Modal */}
      {showCreateTeamModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
          <div className="w-full max-w-md rounded-3xl border border-[#D4AF37]/35 bg-[#060D1A] p-6 shadow-2xl">
            <h3 className="font-display text-xl font-bold text-white">Create Independent Team</h3>
            <p className="mt-1 text-xs text-slate-400">
              Teams created here are stored in /independentTeams and remain fully isolated from franchise purses.
            </p>

            <form onSubmit={handleCreateTeam} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300">Team Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. MCC Cricket Club"
                  value={teamName}
                  onChange={(e) => setTeamName(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#D4AF37] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300">
                    Short Code (3-4 letters)
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    required
                    placeholder="MCC"
                    value={teamShortCode}
                    onChange={(e) => setTeamShortCode(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#D4AF37] focus:outline-none uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300">City / Region</label>
                  <input
                    type="text"
                    placeholder="London"
                    value={teamCity}
                    onChange={(e) => setTeamCity(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">Team Category</label>
                <select
                  value={teamCategory}
                  onChange={(e) =>
                    setTeamCategory(e.target.value as 'test' | 'friendly' | 'practice')
                  }
                  aria-label="Team Category"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                >
                  <option value="friendly" className="bg-[#060D1A]">
                    Friendly / General
                  </option>
                  <option value="test" className="bg-[#060D1A]">
                    Test Match Club
                  </option>
                  <option value="practice" className="bg-[#060D1A]">
                    Practice Squad
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs text-slate-300">
                  Primary Color
                  <input
                    type="color"
                    value={teamPrimaryColor}
                    onChange={(e) => setTeamPrimaryColor(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-white/15 bg-[#050A14] p-1"
                  />
                </label>
                <label className="block text-xs text-slate-300">
                  Secondary Color
                  <input
                    type="color"
                    value={teamSecondaryColor}
                    onChange={(e) => setTeamSecondaryColor(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-white/15 bg-[#050A14] p-1"
                  />
                </label>
              </div>

              <div className="mt-6 flex items-center justify-end gap-3 pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setShowCreateTeamModal(false)}
                  className="rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/5 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="gold-metallic-btn rounded-xl px-5 py-2 text-xs font-semibold shadow-md transition disabled:opacity-50"
                >
                  Create Team
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <DeveloperCredit className="mt-12" />
    </div>
  );
};
