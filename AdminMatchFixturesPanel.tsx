/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CloudRain,
  ExternalLink,
  Lock,
  PlayCircle,
  Plus,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import {
  generateFixturesForTournament,
  getMatchPlayingTeamSize,
  normalizeTournamentConfig,
  validateScheduleMatchCounts,
} from '../../domain/tournamentConfig';
import {
  applyRainRevisionToMatch,
  createBulkFixtures,
  createMatch,
  deleteStandaloneMatch,
  finalizeMatchAndStandings,
  subscribeStandaloneMatches,
  toggleMatchScorecardLock,
  updateMatchDetails,
} from '../../services/rtdb';
import type {
  BallEvent,
  Franchise,
  Innings,
  Match,
  MatchStage,
  Player,
  SquadEntry,
  Tournament,
  TournamentScheduleFormat,
  UserProfile,
} from '../../types/pitchpro';
import {
  AutoSaveStatusBadge,
  EmptyState,
  GlassPanel,
  formatRoleLabel,
} from '../ui/BroadcastPrimitives';
import { useAutoSaveDraft } from '../../hooks/useAutoSaveDraft';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';

interface Props {
  tournament: Tournament;
  franchises: Franchise[];
  matches: Match[];
  players: Player[];
  squadsByFranchise: Record<string, Record<string, SquadEntry>>;
  users: UserProfile[];
  inningsByMatch: Record<string, Innings[]>;
  ballsByMatch: Record<string, BallEvent[]>;
  profile: UserProfile;
  busy: boolean;
  runAction: (fn: () => Promise<void>, successMessage?: string) => Promise<void>;
}

export const AdminMatchFixturesPanel: React.FC<Props> = ({
  tournament,
  franchises,
  matches,
  players,
  squadsByFranchise,
  users,
  inningsByMatch,
  ballsByMatch,
  profile,
  busy,
  runAction,
}) => {
  const config = normalizeTournamentConfig(tournament.config);
  const [genFormat, setGenFormat] = useState<TournamentScheduleFormat>(config.scheduleFormat);
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [defaultTime, setDefaultTime] = useState('19:30');
  const [defaultVenue, setDefaultVenue] = useState(tournament.venueCity || 'Main Cricket Stadium');

  // Single Match Create
  const [homeId, setHomeId] = useState(franchises[0]?.id ?? '');
  const [awayId, setAwayId] = useState(franchises[1]?.id ?? '');
  const [stage, setStage] = useState<MatchStage>('league');
  const [venue, setVenue] = useState(tournament.venueCity || 'Main Cricket Stadium');
  const [scheduledDate, setScheduledDate] = useState(new Date().toISOString().slice(0, 10));
  const [scheduledTime, setScheduledTime] = useState('19:30');
  const [oversPerInnings, setOversPerInnings] = useState(config.oversPerInnings);
  const [activeFixtureTab, setActiveFixtureTab] = useState<'tournament' | 'standalone'>('tournament');
  const [standaloneMatches, setStandaloneMatches] = useState<Match[]>([]);

  useEffect(() => {
    const unsub = subscribeStandaloneMatches((items) => {
      setStandaloneMatches(
        [...items].sort((a, b) =>
          (b.scheduledDate || '').localeCompare(a.scheduledDate || '')
        )
      );
    });
    return () => unsub();
  }, []);

  // Match Inspector / Editor
  const [selectedMatchId, setSelectedMatchId] = useState<string>('');
  const [rainOvers, setRainOvers] = useState<number>(10);
  const [rainTarget, setRainTarget] = useState<number>(95);
  const [rainReason, setRainReason] = useState('Rain interruption — revised target applied');
  const [lockReason, setLockReason] = useState('Verified official scorecard');
  const [adminTieWinnerId, setAdminTieWinnerId] = useState('');

  const isOnline = useOnlineStatus();
  const singleMatchDraft = useAutoSaveDraft({
    draftKey: `admin_single_match_${tournament.id}`,
    value: { homeId, awayId, stage, venue, scheduledDate, scheduledTime, oversPerInnings },
    serverUpdatedAt: null,
    isOnline,
    remoteEnabled: false,
    label: 'New match draft',
    onRemoteSave: async () => undefined,
    onRestoreDraft: (d) => {
      if (d.homeId) setHomeId(d.homeId);
      if (d.awayId) setAwayId(d.awayId);
      if (d.stage) setStage(d.stage);
      if (d.venue) setVenue(d.venue);
      if (d.scheduledDate) setScheduledDate(d.scheduledDate);
      if (d.scheduledTime) setScheduledTime(d.scheduledTime);
      if (typeof d.oversPerInnings === 'number') setOversPerInnings(d.oversPerInnings);
    },
  });

  const franchiseMap = useMemo(() => new Map(franchises.map((f) => [f.id, f])), [franchises]);
  const scorers = useMemo(
    () => users.filter((u) => u.status === 'active' && u.role === 'scorer'),
    [users]
  );

  const scheduleCheck = useMemo(
    () => validateScheduleMatchCounts(franchises, matches, genFormat),
    [franchises, matches, genFormat]
  );

  const selectedMatch = useMemo(
    () => matches.find((m) => m.id === selectedMatchId) ?? matches[0] ?? null,
    [matches, selectedMatchId]
  );

  const handleGenerateFixtures = () => {
    const drafts = generateFixturesForTournament({
      tournament,
      franchises,
      scheduleFormat: genFormat,
      startDate,
      defaultTime,
      defaultVenue,
      existingMatchCount: matches.length,
    });
    if (drafts.length === 0) return;
    void runAction(
      () => createBulkFixtures(tournament.id, drafts, profile).then(() => undefined),
      `Generated ${drafts.length} fixtures (${formatRoleLabel(genFormat)}).`
    );
  };

  const handleCreateSingleMatch = (e: React.FormEvent) => {
    e.preventDefault();
    const h = homeId || franchises[0]?.id;
    const a = awayId || franchises[1]?.id;
    if (!h || !a || h === a) return;
    const isTest = tournament.format === 'Test' || Boolean(config.testConfig);
    void runAction(
      async () => {
        await createMatch(
          tournament.id,
          {
            matchNumber: matches.length + 1,
            matchType: isTest ? 'test' : 'tournament',
            testConfig: isTest ? config.testConfig : null,
            stage,
            roundLabel: formatRoleLabel(stage),
            homeFranchiseId: h,
            awayFranchiseId: a,
            venue: venue.trim() || tournament.venueCity,
            scheduledDate,
            scheduledTime,
            scheduledAt: `${scheduledDate} ${scheduledTime}`,
            oversPerInnings,
            powerplayOvers: config.powerplayOvers,
            maxOversPerBowler: config.maxOversPerBowler,
            playingTeamSize: getMatchPlayingTeamSize(null, config),
          },
          profile
        );
        singleMatchDraft.markCleanBaseline(
          { homeId, awayId, stage, venue, scheduledDate, scheduledTime, oversPerInnings },
          null
        );
      },
      `Scheduled Match #${matches.length + 1}.`
    );
  };

  const toggleScorerAssignment = (match: Match, scorerUid: string) => {
    const current = { ...(match.assignedScorerUids ?? {}) };
    if (current[scorerUid]) delete current[scorerUid];
    else current[scorerUid] = true;
    void runAction(
      () =>
        updateMatchDetails(
          tournament.id,
          match.id,
          { assignedScorerUids: current },
          profile,
          `Updated assigned scorers for Match #${match.matchNumber}`
        ),
      'Updated match scorer assignment.'
    );
  };

  const togglePlayingXIPlayer = (match: Match, side: 'home' | 'away', playerId: string) => {
    const key = side === 'home' ? 'homePlayingXI' : 'awayPlayingXI';
    const current = new Set(match[key] ?? []);
    if (current.has(playerId)) current.delete(playerId);
    else if (current.size < config.playingXI) current.add(playerId);
    void runAction(
      () =>
        updateMatchDetails(
          tournament.id,
          match.id,
          { [key]: Array.from(current) },
          profile,
          `Updated ${side} Playing XI for Match #${match.matchNumber}`
        ),
      `Updated ${side === 'home' ? 'Home' : 'Away'} Playing XI (${current.size}/${config.playingXI}).`
    );
  };

  const homeSquadPlayers = useMemo(() => {
    if (!selectedMatch) return [];
    const ids = new Set(Object.keys(squadsByFranchise[selectedMatch.homeFranchiseId] ?? {}));
    return players.filter(
      (p) => ids.has(p.id) || p.soldToFranchiseId === selectedMatch.homeFranchiseId
    );
  }, [selectedMatch, squadsByFranchise, players]);

  const awaySquadPlayers = useMemo(() => {
    if (!selectedMatch) return [];
    const ids = new Set(Object.keys(squadsByFranchise[selectedMatch.awayFranchiseId] ?? {}));
    return players.filter(
      (p) => ids.has(p.id) || p.soldToFranchiseId === selectedMatch.awayFranchiseId
    );
  }, [selectedMatch, squadsByFranchise, players]);

  const handleDeleteStandalone = (match: Match) => {
    if (
      !window.confirm(
        `Delete standalone match "${match.matchLabel || `#${match.matchNumber}`}"? This cannot be undone.`
      )
    ) {
      return;
    }
    void runAction(
      () => deleteStandaloneMatch(match.id, profile),
      `Deleted standalone match #${match.matchNumber}.`
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Tab Switcher: Tournament Fixtures vs Standalone Fixtures */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#060D1A]/80 p-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveFixtureTab('tournament')}
            className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold transition ${
              activeFixtureTab === 'tournament'
                ? 'gold-metallic-btn'
                : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            Tournament Fixtures ({matches.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveFixtureTab('standalone')}
            className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold transition flex items-center gap-2 ${
              activeFixtureTab === 'standalone'
                ? 'gold-metallic-btn'
                : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            <span>Standalone Fixtures ({standaloneMatches.length})</span>
            {standaloneMatches.length > 0 && (
              <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] text-amber-300 font-mono-tabular">
                Test / Friendly / Practice
              </span>
            )}
          </button>
        </div>

        <Link
          to="/matches"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-semibold text-slate-200 hover:bg-white/10"
        >
          <Calendar className="h-4 w-4 text-[#D4AF37]" /> Open Matches Hub
        </Link>
      </div>

      {activeFixtureTab === 'standalone' ? (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Standalone Matches Management
              </h2>
              <p className="text-xs text-slate-400">
                Independent Test matches, Friendly fixtures, and Practice games. These operate outside tournament standings and do not affect franchise auction records.
              </p>
            </div>
            <Link
              to="/matches"
              className="gold-metallic-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 text-xs font-semibold"
            >
              <Plus className="h-4 w-4" /> Create Standalone Match
            </Link>
          </div>

          {standaloneMatches.length === 0 ? (
            <GlassPanel accent="obsidian" className="p-8">
              <EmptyState
                icon={<Calendar className="h-8 w-8 text-[#D4AF37]" />}
                title="No Standalone Matches Yet"
                description="Create a standalone Test match, Friendly match, or Practice match without requiring a tournament."
              />
            </GlassPanel>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {standaloneMatches.map((m) => {
                const matchTypeLabel =
                  m.matchType === 'test'
                    ? 'Test Match'
                    : m.matchType === 'practice'
                    ? 'Practice Match'
                    : 'Friendly Match';
                const typeBadgeClass =
                  m.matchType === 'test'
                    ? 'border-sky-500/30 bg-sky-500/10 text-sky-400'
                    : m.matchType === 'practice'
                    ? 'border-purple-500/30 bg-purple-500/10 text-purple-300'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400';

                return (
                  <GlassPanel
                    key={m.id}
                    accent="gold"
                    className="p-5 flex flex-col justify-between space-y-4"
                  >
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${typeBadgeClass}`}
                        >
                          {matchTypeLabel}
                        </span>
                        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-mono-tabular text-slate-300 uppercase">
                          {m.status.replace('_', ' ')}
                        </span>
                      </div>

                      <div>
                        <h3 className="font-display text-base font-bold text-white">
                          {m.homeTeamName || 'Team 1'} vs {m.awayTeamName || 'Team 2'}
                        </h3>
                        <p className="text-xs text-slate-400 mt-1">
                          {m.venue || 'TBD'} · {m.scheduledDate || 'Date TBD'}{' '}
                          {m.scheduledTime ? `@ ${m.scheduledTime}` : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
                        <span className="rounded-md border border-white/10 bg-white/5 px-2 py-1">
                          Squad: {m.playingTeamSize ?? 11}-a-side
                        </span>
                        {m.matchType === 'test' && m.testConfig ? (
                          <span className="rounded-md border border-white/10 bg-white/5 px-2 py-1">
                            {m.testConfig.durationDays ?? 5} Days · {m.testConfig.oversPerDay ?? 90} ov/day
                          </span>
                        ) : (
                          <span className="rounded-md border border-white/10 bg-white/5 px-2 py-1">
                            {m.oversPerInnings ?? 20} Overs
                          </span>
                        )}
                      </div>

                      {m.resultSummary && (
                        <div className="rounded-lg border border-[#D4AF37]/30 bg-[#D4AF37]/10 p-2 text-xs font-semibold text-[#F3D37A]">
                          {m.resultSummary}
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Link
                          to={`/scorer?matchId=${m.id}&scope=standalone`}
                          className="gold-metallic-btn inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap"
                        >
                          <PlayCircle className="h-3.5 w-3.5" /> Score Desk
                        </Link>
                        <Link
                          to={`/live?matchId=${m.id}&scope=standalone`}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs text-slate-300 hover:bg-white/10"
                        >
                          <ExternalLink className="h-3 w-3" /> Live
                        </Link>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteStandalone(m)}
                        aria-label="Delete standalone match"
                        className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </GlassPanel>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Format Fixture Generator */}
        <GlassPanel accent="gold" className="lg:col-span-6 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Calendar className="h-5 w-5 text-[#D4AF37]" />
            <h2 className="font-display text-lg font-semibold text-white">
              Tournament Fixture Generator
            </h2>
          </div>
          <p className="text-xs text-slate-300">
            Generate official schedules for single/double round-robin, knockout, league + playoffs,
            or custom formats and validate match counts per franchise.
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-slate-300">
              Schedule Format
              <select
                value={genFormat}
                onChange={(e) => setGenFormat(e.target.value as TournamentScheduleFormat)}
                className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
              >
                <option value="single_round_robin">Single Round-Robin</option>
                <option value="double_round_robin">Double Round-Robin</option>
                <option value="knockout">Knockout Bracket</option>
                <option value="league_playoffs">League + Playoffs</option>
                <option value="custom">Custom Starter</option>
              </select>
            </label>

            <label className="block text-xs font-medium text-slate-300">
              Default Venue
              <input
                type="text"
                value={defaultVenue}
                onChange={(e) => setDefaultVenue(e.target.value)}
                className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
              />
            </label>

            <label className="block text-xs font-medium text-slate-300">
              Start Date
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
              />
            </label>

            <label className="block text-xs font-medium text-slate-300">
              Default Start Time
              <input
                type="time"
                value={defaultTime}
                onChange={(e) => setDefaultTime(e.target.value)}
                className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={busy || franchises.length < 2}
            onClick={handleGenerateFixtures}
            className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 text-sm font-semibold disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Generate Fixtures ({franchises.length} Franchises)
          </button>

          {matches.length > 0 && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                scheduleCheck.valid
                  ? 'border-emerald-500/35 bg-emerald-950/25 text-emerald-200'
                  : 'border-amber-500/35 bg-amber-950/25 text-amber-200'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                {scheduleCheck.valid ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-400" />
                )}
                <span>
                  {scheduleCheck.valid
                    ? 'Schedule Match-Count Validation Passed'
                    : 'Schedule Validation Warnings'}
                </span>
              </div>
              {scheduleCheck.warnings.length > 0 && (
                <ul className="mt-1.5 list-disc pl-5 space-y-0.5">
                  {scheduleCheck.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </GlassPanel>

        {/* Manual Match Creator */}
        <GlassPanel accent="obsidian" className="lg:col-span-6 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-white">
              Create Individual Match
            </h2>
            {singleMatchDraft.hasRestorableDraft && (
              <div className="flex flex-wrap items-center gap-2">
                <AutoSaveStatusBadge
                  state={singleMatchDraft.syncState}
                  detail="Draft kept locally"
                />
                <button
                  type="button"
                  onClick={() => singleMatchDraft.restoreSavedDraft()}
                  className="min-h-[32px] rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-2.5 text-[11px] font-semibold text-[#F3D37A] hover:bg-[#D4AF37]/20"
                >
                  Restore
                </button>
                <button
                  type="button"
                  onClick={() => singleMatchDraft.discardDraft()}
                  className="min-h-[32px] rounded-lg border border-white/15 bg-white/5 px-2.5 text-[11px] font-medium text-slate-300 hover:text-white"
                >
                  Discard
                </button>
              </div>
            )}
          </div>
          <form onSubmit={handleCreateSingleMatch} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-slate-300">
                Home Franchise
                <select
                  value={homeId || franchises[0]?.id || ''}
                  onChange={(e) => setHomeId(e.target.value)}
                  className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                >
                  {franchises.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.shortCode})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-300">
                Away Franchise
                <select
                  value={awayId || franchises[1]?.id || ''}
                  onChange={(e) => setAwayId(e.target.value)}
                  className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                >
                  {franchises.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.shortCode})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-300">
                Stage
                <select
                  value={stage}
                  onChange={(e) => setStage(e.target.value as MatchStage)}
                  className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                >
                  <option value="league">League</option>
                  <option value="qualifier">Qualifier</option>
                  <option value="eliminator">Eliminator</option>
                  <option value="semi_final">Semi-Final</option>
                  <option value="final">Final</option>
                  <option value="custom">Custom</option>
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-300">
                Match Overs
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={oversPerInnings}
                  onChange={(e) => setOversPerInnings(Number(e.target.value))}
                  className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white font-mono-tabular"
                />
              </label>
              <label className="block text-xs font-medium text-slate-300">
                Date
                <input
                  type="date"
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                />
              </label>
              <label className="block text-xs font-medium text-slate-300">
                Start Time
                <input
                  type="time"
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                />
              </label>
            </div>
            <label className="block text-xs font-medium text-slate-300">
              Venue
              <input
                type="text"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
              />
            </label>
            <button
              type="submit"
              disabled={busy || franchises.length < 2}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-5 text-sm font-semibold text-[#F2CF66] hover:bg-[#D4AF37]/25 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Add Match Fixture
            </button>
          </form>
        </GlassPanel>
      </div>

      {/* Fixtures List & Match Governance */}
      {matches.length === 0 ? (
        <EmptyState
          icon={<Calendar className="h-5 w-5" />}
          title="No Matches Scheduled Yet"
          description="Use the Fixture Generator or Create Individual Match above to schedule tournament matches."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <GlassPanel accent="obsidian" className="lg:col-span-5 p-5">
            <h3 className="font-display text-base font-semibold text-white">
              Scheduled Matches ({matches.length})
            </h3>
            <div className="mt-4 max-h-[540px] space-y-2.5 overflow-y-auto pr-1">
              {[...matches]
                .sort((a, b) => a.matchNumber - b.matchNumber)
                .map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMatchId(m.id)}
                    className={`w-full rounded-xl border p-3.5 text-left transition ${
                      selectedMatch?.id === m.id
                        ? 'border-[#D4AF37] bg-[#D4AF37]/10'
                        : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>
                        Match #{m.matchNumber} · {formatRoleLabel(m.stage)}
                      </span>
                      <span className="font-semibold text-[#F4D576] capitalize">
                        {formatRoleLabel(m.status)}
                        {m.isScorecardLocked ? ' · Locked' : ''}
                      </span>
                    </div>
                    <p className="mt-1 font-semibold text-white text-sm">
                      {franchiseMap.get(m.homeFranchiseId)?.shortCode ?? m.homeFranchiseId} vs{' '}
                      {franchiseMap.get(m.awayFranchiseId)?.shortCode ?? m.awayFranchiseId}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {m.venue} · {m.scheduledAt}
                    </p>
                  </button>
                ))}
            </div>
          </GlassPanel>

          {selectedMatch && (
            <GlassPanel accent="obsidian" className="lg:col-span-7 p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <p className="text-xs text-[#D4AF37]">
                    Match #{selectedMatch.matchNumber} Governance ·{' '}
                    {selectedMatch.oversPerInnings ?? config.oversPerInnings} Overs
                  </p>
                  <h3 className="mt-1 font-display text-xl font-bold text-white">
                    {franchiseMap.get(selectedMatch.homeFranchiseId)?.name ??
                      selectedMatch.homeFranchiseId}{' '}
                    vs{' '}
                    {franchiseMap.get(selectedMatch.awayFranchiseId)?.name ??
                      selectedMatch.awayFranchiseId}
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedMatch.status}
                    disabled={busy}
                    onChange={(e) => {
                      const next = e.target.value as Match['status'];
                      if (next === 'abandoned') {
                        void runAction(
                          () =>
                            finalizeMatchAndStandings({
                              tournament,
                              match: { ...selectedMatch, status: 'abandoned' },
                              franchises,
                              allMatches: matches,
                              players,
                              inningsByMatch,
                              ballsByMatch,
                              superOverWinnerOverride: {
                                winnerFranchiseId: null,
                                resultSummary: 'Match abandoned / No Result',
                              },
                              actor: profile,
                            }).then(() => undefined),
                          `Match #${selectedMatch.matchNumber} marked abandoned & points updated.`
                        );
                        return;
                      }
                      void runAction(
                        () =>
                          updateMatchDetails(
                            tournament.id,
                            selectedMatch.id,
                            { status: next },
                            profile,
                            `Changed Match #${selectedMatch.matchNumber} status to ${next}`
                          ),
                        `Match status updated to ${formatRoleLabel(next)}.`
                      );
                    }}
                    className="min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs font-semibold text-[#F2CF66]"
                  >
                    <option value="scheduled">Scheduled</option>
                    <option value="toss">Toss</option>
                    <option value="live">Live</option>
                    <option value="innings_break">Innings Break</option>
                    <option value="super_over">Super Over</option>
                    <option value="completed">Completed</option>
                    <option value="abandoned">Abandoned (No Result)</option>
                  </select>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        () =>
                          toggleMatchScorecardLock(
                            tournament.id,
                            selectedMatch,
                            !selectedMatch.isScorecardLocked,
                            lockReason,
                            profile
                          ),
                        selectedMatch.isScorecardLocked
                          ? 'Scorecard unlocked.'
                          : 'Official scorecard verified & locked.'
                      )
                    }
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-semibold text-white hover:bg-white/10"
                  >
                    {selectedMatch.isScorecardLocked ? (
                      <>
                        <Unlock className="h-3.5 w-3.5 text-amber-300" /> Unlock Scorecard
                      </>
                    ) : (
                      <>
                        <Lock className="h-3.5 w-3.5 text-[#D4AF37]" /> Lock Scorecard
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Scorer & Chief Scorer Assignment */}
              <div className="space-y-3">
                <h4 className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Users className="h-4 w-4 text-[#D4AF37]" />
                  Scorer &amp; Chief Scorer Assignment
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs text-slate-300">
                    Chief Scorer (Official Match Submission)
                    <select
                      value={selectedMatch.chiefScorerUid ?? ''}
                      disabled={busy}
                      onChange={(e) =>
                        void runAction(
                          () =>
                            updateMatchDetails(
                              tournament.id,
                              selectedMatch.id,
                              { chiefScorerUid: e.target.value || null },
                              profile,
                              `Assigned Chief Scorer on Match #${selectedMatch.matchNumber}`
                            ),
                          'Updated Chief Scorer.'
                        )
                      }
                      className="mt-1.5 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                    >
                      <option value="">Unassigned</option>
                      {scorers
                        .filter((s) => s.scorerTier === 'chief_scorer')
                        .map((s) => (
                          <option key={s.uid} value={s.uid}>
                            {s.displayName} ({s.email})
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="block text-xs text-slate-300">
                    Scorecard Lock / Audit Note
                    <input
                      type="text"
                      value={lockReason}
                      onChange={(e) => setLockReason(e.target.value)}
                      className="mt-1.5 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                    />
                  </label>
                </div>

                {scorers.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {scorers.map((sc) => {
                      const assigned = Boolean(selectedMatch.assignedScorerUids?.[sc.uid]);
                      return (
                        <button
                          key={sc.uid}
                          type="button"
                          disabled={busy}
                          onClick={() => toggleScorerAssignment(selectedMatch, sc.uid)}
                          className={`min-h-[36px] rounded-lg border px-3 text-xs transition ${
                            assigned
                              ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#F2CF66]'
                              : 'border-white/15 bg-white/5 text-slate-300 hover:text-white'
                          }`}
                        >
                          {assigned ? 'Assigned: ' : '+ Assign '}
                          {sc.displayName}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Playing XI Selector */}
              <div className="border-t border-white/10 pt-4 space-y-3">
                <h4 className="text-xs font-semibold text-white">
                  Playing XI Selection (Target: {config.playingXI} per side)
                </h4>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {[
                    {
                      side: 'home' as const,
                      label:
                        franchiseMap.get(selectedMatch.homeFranchiseId)?.shortCode ?? 'Home XI',
                      roster: homeSquadPlayers,
                      selectedIds: new Set(selectedMatch.homePlayingXI ?? []),
                    },
                    {
                      side: 'away' as const,
                      label:
                        franchiseMap.get(selectedMatch.awayFranchiseId)?.shortCode ?? 'Away XI',
                      roster: awaySquadPlayers,
                      selectedIds: new Set(selectedMatch.awayPlayingXI ?? []),
                    },
                  ].map((col) => (
                    <div
                      key={col.side}
                      className="rounded-xl border border-white/10 bg-[#060D1A]/70 p-3 space-y-2"
                    >
                      <p className="text-xs font-semibold text-[#F2CF66]">
                        {col.label} ({col.selectedIds.size}/{config.playingXI})
                      </p>
                      {col.roster.length === 0 ? (
                        <p className="text-[11px] text-slate-400">
                          Acquire players via Auction, Draft, or Retention to pick Playing XI.
                        </p>
                      ) : (
                        <div className="max-h-36 overflow-y-auto space-y-1">
                          {col.roster.map((p) => {
                            const active = col.selectedIds.has(p.id);
                            return (
                              <button
                                key={p.id}
                                type="button"
                                disabled={busy}
                                onClick={() => togglePlayingXIPlayer(selectedMatch, col.side, p.id)}
                                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                                  active
                                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                                    : 'bg-white/[0.03] text-slate-300 hover:bg-white/10'
                                }`}
                              >
                                <span className="truncate">{p.fullName}</span>
                                <span className="text-[10px] uppercase">{p.role}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Rain Interruption & Super Over Admin Exception Resolution */}
              <div className="border-t border-white/10 pt-4 space-y-3">
                <h4 className="flex items-center gap-2 text-xs font-semibold text-white">
                  <CloudRain className="h-4 w-4 text-[#D4AF37]" />
                  Rain Interruption / Revised Target
                </h4>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={rainOvers}
                    onChange={(e) => setRainOvers(Number(e.target.value))}
                    placeholder="Revised Overs"
                    className="min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white font-mono-tabular"
                  />
                  <input
                    type="number"
                    min={1}
                    value={rainTarget}
                    onChange={(e) => setRainTarget(Number(e.target.value))}
                    placeholder="Revised Target"
                    className="min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white font-mono-tabular"
                  />
                  <input
                    type="text"
                    value={rainReason}
                    onChange={(e) => setRainReason(e.target.value)}
                    placeholder="Reason"
                    className="sm:col-span-2 min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () =>
                        applyRainRevisionToMatch(
                          tournament.id,
                          selectedMatch,
                          rainOvers,
                          rainTarget,
                          rainReason,
                          profile
                        ),
                      `Applied rain revision (${rainOvers} overs, target ${rainTarget}).`
                    )
                  }
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-4 text-xs font-semibold text-[#F2CF66]"
                >
                  Apply Rain Target Revision
                </button>

                {selectedMatch.status === 'super_over' && (
                  <div className="mt-3 rounded-xl border border-amber-500/35 bg-amber-950/20 p-3 space-y-2">
                    <p className="text-xs font-semibold text-amber-200">
                      Exceptional Super Over Admin Resolution (when further play is impossible)
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={adminTieWinnerId}
                        onChange={(e) => setAdminTieWinnerId(e.target.value)}
                        className="min-h-[38px] rounded-lg border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                      >
                        <option value="">Declare Tie / Shared Points</option>
                        <option value={selectedMatch.homeFranchiseId}>
                          Award Win to{' '}
                          {franchiseMap.get(selectedMatch.homeFranchiseId)?.shortCode}
                        </option>
                        <option value={selectedMatch.awayFranchiseId}>
                          Award Win to{' '}
                          {franchiseMap.get(selectedMatch.awayFranchiseId)?.shortCode}
                        </option>
                      </select>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(
                            () =>
                              finalizeMatchAndStandings({
                                tournament,
                                match: selectedMatch,
                                franchises,
                                allMatches: matches,
                                players,
                                inningsByMatch,
                                ballsByMatch,
                                superOverWinnerOverride: {
                                  winnerFranchiseId: adminTieWinnerId || null,
                                  resultSummary: adminTieWinnerId
                                    ? `${franchiseMap.get(adminTieWinnerId)?.shortCode ?? adminTieWinnerId} awarded match by Admin exception rule`
                                    : 'Match declared Tied (points shared — further Super Overs impossible)',
                                  adminTieResolution: true,
                                },
                                actor: profile,
                              }),
                            'Applied Admin Super Over resolution and recalculated standings.'
                          )
                        }
                        className="min-h-[38px] rounded-lg bg-[#D4AF37] px-3.5 text-xs font-semibold text-[#060D1A]"
                      >
                        Resolve Exceptional Tie
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </GlassPanel>
          )}
        </div>
      )}
    </div>
  )}
</div>
);
};
