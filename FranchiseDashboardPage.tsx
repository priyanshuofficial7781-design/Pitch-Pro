/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Calendar,
  Download,
  Gavel,
  Shield,
  Shuffle,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import franchiseWarRoomImg from '../assets/images/franchise_war_room_1796157261935.jpg';
import {
  AnimatedNumber,
  DashboardSkeleton,
  EmptyState,
  ErrorBanner,
  GlassPanel,
  RoleHeroBanner,
  formatCurrency,
  formatRoleLabel,
} from '../components/ui/BroadcastPrimitives';
import { PurseAllocationChart } from '../components/ui/PremiumCharts';
import { useAuth } from '../contexts/AuthContext';
import {
  checkSquadQuotaGaps,
  getMinimumNextBid,
  validateBidPlacement,
  validateDraftPick,
} from '../domain/auctionEngine';
import { downloadTextFile, toCsv } from '../domain/backupAndExport';
import { normalizeTournamentConfig } from '../domain/tournamentConfig';
import { useConnectionStatus } from '../hooks/useConnectionStatus';
import { TRANSLATIONS } from '../i18n/translations';
import { isFirebaseConfigured } from '../lib/firebase';
import {
  executeDraftSelection,
  placeOpenBid,
  subscribeCollection,
  subscribeValue,
} from '../services/rtdb';
import type {
  AuctionSession,
  DraftOrderRound,
  Franchise,
  FranchiseMember,
  Match,
  Player,
  PlayerRole,
  PurchaseRecord,
  SquadEntry,
  Tournament,
} from '../types/pitchpro';

const ROLE_LABELS: Array<{ role: PlayerRole; label: string }> = [
  { role: 'batter', label: 'Batters' },
  { role: 'bowler', label: 'Bowlers' },
  { role: 'all_rounder', label: 'All-Rounders' },
  { role: 'wicket_keeper', label: 'Wicket-Keepers' },
];

export const FranchiseDashboardPage: React.FC = () => {
  const { profile, language } = useAuth();
  const { isOnline, rtdbConnected } = useConnectionStatus();
  const t = TRANSLATIONS[language];

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [franchises, setFranchises] = useState<Franchise[]>([]);
  const [selectedFranchiseId, setSelectedFranchiseId] = useState('');
  const [members, setMembers] = useState<FranchiseMember[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [squadEntries, setSquadEntries] = useState<SquadEntry[]>([]);
  const [auction, setAuction] = useState<AuctionSession | null>(null);
  const [draftRounds, setDraftRounds] = useState<Record<string, DraftOrderRound>>({});
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [customBid, setCustomBid] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const canTransmitBid = isOnline && (!isFirebaseConfigured || rtdbConnected);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const unsub = subscribeCollection<Tournament>(
      'tournaments',
      (list) => {
        const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
        setTournaments(sorted);
        if (sorted.length > 0 && !selectedTournamentId) {
          setSelectedTournamentId(sorted[0].id);
        }
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [selectedTournamentId]);

  useEffect(() => {
    if (!selectedTournamentId) return;
    const onSubError = (err: Error) => setError(err.message);
    const subs = [
      subscribeCollection<Franchise>(
        `franchises/${selectedTournamentId}`,
        (list) => {
          setFranchises(list);
          if (profile?.franchiseId && list.some((f) => f.id === profile.franchiseId)) {
            setSelectedFranchiseId(profile.franchiseId);
          } else if (list.length > 0 && !selectedFranchiseId) {
            setSelectedFranchiseId(list[0].id);
          }
        },
        onSubError
      ),
      subscribeCollection<Player>(`players/${selectedTournamentId}`, setPlayers, onSubError),
      subscribeCollection<Match>(`matches/${selectedTournamentId}`, setMatches, onSubError),
      subscribeValue<AuctionSession>(`auctions/${selectedTournamentId}`, setAuction, onSubError),
      subscribeValue<Record<string, DraftOrderRound>>(
        `draftOrders/${selectedTournamentId}/rounds`,
        (v) => setDraftRounds(v ?? {}),
        onSubError
      ),
      subscribeCollection<PurchaseRecord>(
        `purchases/${selectedTournamentId}`,
        (list) => setPurchases([...list].sort((a, b) => b.timestamp - a.timestamp)),
        onSubError
      ),
    ];
    return () => subs.forEach((u) => u());
  }, [selectedTournamentId, profile?.franchiseId, selectedFranchiseId]);

  const activeTournament = useMemo(
    () => tournaments.find((item) => item.id === selectedTournamentId) ?? null,
    [tournaments, selectedTournamentId]
  );
  const config = useMemo(
    () => normalizeTournamentConfig(activeTournament?.config),
    [activeTournament]
  );

  const activeFranchise = useMemo(() => {
    if (profile?.role === 'franchise_owner' && profile.franchiseId) {
      return franchises.find((f) => f.id === profile.franchiseId) ?? null;
    }
    return franchises.find((f) => f.id === selectedFranchiseId) ?? null;
  }, [franchises, selectedFranchiseId, profile]);

  useEffect(() => {
    if (!selectedTournamentId || !activeFranchise?.id) {
      setSquadEntries([]);
      setMembers([]);
      return;
    }
    const onSubError = (err: Error) => setError(err.message);
    const u1 = subscribeCollection<SquadEntry>(
      `squads/${selectedTournamentId}/${activeFranchise.id}`,
      setSquadEntries,
      onSubError
    );
    const u2 = subscribeCollection<FranchiseMember>(
      `franchiseMembers/${selectedTournamentId}/${activeFranchise.id}`,
      setMembers,
      onSubError
    );
    return () => {
      u1();
      u2();
    };
  }, [selectedTournamentId, activeFranchise?.id]);

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const franchiseMap = useMemo(() => new Map(franchises.map((f) => [f.id, f])), [franchises]);

  const squadPlayers = useMemo(() => {
    if (!activeFranchise) return [];
    if (squadEntries.length > 0) {
      return squadEntries
        .map((entry) => ({ entry, player: playerMap.get(entry.playerId) }))
        .filter((x) => x.player !== undefined);
    }
    return players
      .filter((p) => p.soldToFranchiseId === activeFranchise.id)
      .map((player) => ({
        entry: {
          playerId: player.id,
          franchiseId: activeFranchise.id,
          tournamentId: activeFranchise.tournamentId,
          acquiredPrice: player.soldPrice ?? player.basePrice,
          acquisitionType: 'auction' as const,
          acquiredAt: player.updatedAt,
        },
        player,
      }));
  }, [activeFranchise, players, squadEntries, playerMap]);

  const normalizedSquadEntries = useMemo(
    () => squadPlayers.map((s) => s.entry),
    [squadPlayers]
  );

  const quotaAnalysis = useMemo(
    () => checkSquadQuotaGaps(normalizedSquadEntries, playerMap, config),
    [normalizedSquadEntries, playerMap, config]
  );

  const franchisePurchases = useMemo(
    () =>
      activeFranchise
        ? purchases.filter((p) => p.franchiseId === activeFranchise.id)
        : [],
    [purchases, activeFranchise]
  );

  const franchiseFixtures = useMemo(() => {
    if (!activeFranchise) return [];
    return matches
      .filter(
        (m) =>
          m.homeFranchiseId === activeFranchise.id || m.awayFranchiseId === activeFranchise.id
      )
      .sort((a, b) => a.matchNumber - b.matchNumber);
  }, [matches, activeFranchise]);

  const currentAuctionPlayer = auction?.currentPlayerId
    ? playerMap.get(auction.currentPlayerId) ?? null
    : null;
  const minimumNextBid = useMemo(() => {
    if (!auction || !currentAuctionPlayer) return 0;
    return getMinimumNextBid(auction, currentAuctionPlayer, config);
  }, [auction, currentAuctionPlayer, config]);

  const countdownSec = auction?.countdownEndsAt
    ? Math.max(0, Math.ceil((auction.countdownEndsAt - nowMs) / 1000))
    : 0;

  const activeDraftRound = useMemo(
    () => Object.values(draftRounds).find((r) => r.status === 'active') ?? null,
    [draftRounds]
  );
  const isMyDraftTurn = Boolean(
    activeDraftRound &&
      activeFranchise &&
      activeDraftRound.franchiseOrder[activeDraftRound.currentTurnIndex] === activeFranchise.id
  );
  const draftEligiblePlayers = useMemo(
    () =>
      players.filter(
        (p) =>
          (p.auctionStatus === 'registered' || p.auctionStatus === 'unsold') &&
          p.registrationStatus !== 'rejected' &&
          p.registrationStatus !== 'pending'
      ),
    [players]
  );

  const purseComparisonItems = useMemo(
    () =>
      franchises.map((f) => ({
        label: f.id === activeFranchise?.id ? `${f.shortCode} (You)` : f.shortCode,
        sublabel: f.city,
        spent: Math.max(0, f.purseTotal - f.purseRemaining),
        remaining: f.purseRemaining,
        cap: f.purseTotal || config.franchisePurseCap,
      })),
    [franchises, activeFranchise?.id, config.franchisePurseCap]
  );

  const currency = config.currencyCode;

  const handleFranchiseBid = async (amount: number) => {
    if (!profile || !activeTournament || !activeFranchise || !currentAuctionPlayer) return;
    if (!canTransmitBid) {
      setError('Cannot place live auction bids while offline or reconnecting to Firebase.');
      return;
    }
    const check = validateBidPlacement({
      auction,
      player: currentAuctionPlayer,
      franchise: activeFranchise,
      bidAmount: amount,
      franchiseSquad: normalizedSquadEntries,
      playerMap,
      config,
    });
    if (!check.valid) {
      setError(check.reason ?? 'Bid rejected by tournament rules.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await placeOpenBid({
        tournament: activeTournament,
        player: currentAuctionPlayer,
        franchise: activeFranchise,
        bidAmount: amount,
        franchiseSquad: normalizedSquadEntries,
        playerMap,
        actor: profile,
      });
      setNotice(
        `Submitted bid of ${formatCurrency(amount, currency)} for ${currentAuctionPlayer.fullName}.`
      );
      setCustomBid('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bid failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDraftPick = async (player: Player) => {
    if (!profile || !activeTournament || !activeFranchise || !activeDraftRound) return;
    if (!canTransmitBid) {
      setError('Live Firebase connection is required to lock in a draft pick.');
      return;
    }
    const check = validateDraftPick({
      draftRound: activeDraftRound,
      franchise: activeFranchise,
      player,
      franchiseSquad: normalizedSquadEntries,
      playerMap,
      config,
    });
    if (!check.valid) {
      setError(check.reason ?? 'Draft pick blocked by rules.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await executeDraftSelection({
        tournament: activeTournament,
        roundNumber: activeDraftRound.roundNumber,
        franchise: activeFranchise,
        player,
        franchiseSquad: normalizedSquadEntries,
        playerMap,
        actor: profile,
      });
      setNotice(`Drafted ${player.fullName} into ${activeFranchise.shortCode}!`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Draft pick failed.');
    } finally {
      setBusy(false);
    }
  };

  const exportFranchiseCsv = () => {
    if (!activeFranchise) return;
    const csv = toCsv(
      ['PlayerCode', 'Player', 'Role', 'Origin', 'Acquisition', 'Price'],
      squadPlayers.map(({ entry, player }) => [
        player?.playerCode ?? entry.playerId,
        player?.fullName ?? entry.playerId,
        player?.role ?? '',
        player?.isOverseas ? 'Overseas' : 'Domestic',
        entry.acquisitionType,
        entry.acquiredPrice,
      ])
    );
    downloadTextFile(
      `${activeFranchise.shortCode.toLowerCase()}-squad-report.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
  };

  const countdownRatio =
    config.bidCountdownSeconds > 0
      ? Math.min(1, Math.max(0, countdownSec / config.bidCountdownSeconds))
      : 0;
  const ringCircumference = 2 * Math.PI * 22;

  return (
    <div className="space-y-6">
      <RoleHeroBanner
        compact
        kicker="Franchise War Room"
        title={
          activeFranchise
            ? `${activeFranchise.name} (${activeFranchise.shortCode})`
            : 'Franchise Command Suite'
        }
        subtitle="Track real-time auction purses, submit instant live bids, execute snake draft selections, and balance tournament role quotas."
        imageSrc={franchiseWarRoomImg}
        imageAlt="Franchise executive strategy boardroom overlooking cricket stadium"
        rightSlot={
          <div className="flex flex-wrap items-center gap-2.5">
            {tournaments.length > 0 && (
              <select
                value={selectedTournamentId}
                onChange={(e) => setSelectedTournamentId(e.target.value)}
                className="min-h-[44px] rounded-xl border border-[#D4AF37]/30 bg-[#050A14]/90 px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              >
                {tournaments.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            )}
            {profile?.role === 'admin' && franchises.length > 0 && (
              <select
                value={selectedFranchiseId}
                onChange={(e) => setSelectedFranchiseId(e.target.value)}
                className="min-h-[44px] rounded-xl border border-[#D4AF37]/30 bg-[#050A14]/90 px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              >
                {franchises.map((f) => (
                  <option key={f.id} value={f.id}>
                    Inspect: {f.name}
                  </option>
                ))}
              </select>
            )}
            {activeFranchise && (
              <button
                type="button"
                onClick={exportFranchiseCsv}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-4 text-xs font-semibold text-[#F4D576] hover:bg-[#D4AF37]/25 whitespace-nowrap"
              >
                <Download className="h-4 w-4" /> {t.exportCsv}
              </button>
            )}
          </div>
        }
      />

      {!canTransmitBid && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-amber-400/40 bg-amber-950/55 px-4 py-3 text-xs font-medium text-amber-100"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
          <span>
            Live connection paused ({!isOnline ? 'Offline' : 'Reconnecting to Firebase'}). Live
            auction bidding and draft selections are disabled until server sync resumes.
          </span>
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
        <DashboardSkeleton label="Loading franchise workspace..." />
      ) : !activeFranchise ? (
        <EmptyState
          icon={<Shield className="h-5 w-5" />}
          title="No Franchise Assigned Yet"
          description={
            profile?.role === 'franchise_owner'
              ? 'Your Franchise Owner account is active, and an Admin will link your account to your franchise once registered.'
              : 'Create a tournament and register franchises in the Admin panel to inspect franchise dashboards.'
          }
        />
      ) : (
        <>
          {/* Purse & Squad KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <GlassPanel accent="gold" className="p-5">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>{t.remainingPurse}</span>
                <Wallet className="h-4 w-4 text-[#D4AF37]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-white">
                <AnimatedNumber
                  value={activeFranchise.purseRemaining}
                  formatter={(val) => formatCurrency(val, currency)}
                />
              </p>
              <p className="mt-1 text-xs text-slate-400">
                of {formatCurrency(activeFranchise.purseTotal, currency)} total
              </p>
            </GlassPanel>

            <GlassPanel accent="obsidian" className="p-5">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>Squad Strength</span>
                <Users className="h-4 w-4 text-[#D4AF37]" />
              </div>
              <p className="mt-2 font-mono-tabular text-2xl font-bold text-white">
                <AnimatedNumber value={squadPlayers.length} /> / {activeFranchise.maxSquadSize}
              </p>
              <p className="mt-1 text-xs text-slate-400">Min required {config.minSquadSize}</p>
            </GlassPanel>

            <GlassPanel accent="obsidian" className="p-5">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>Overseas Slots</span>
                <Shield className="h-4 w-4 text-[#D4AF37]" />
              </div>
              <p className="mt-2 font-mono-tabular text-2xl font-bold text-white">
                <AnimatedNumber value={squadPlayers.filter((s) => s.player?.isOverseas).length} /> /{' '}
                {config.maxOverseasPlayers}
              </p>
              <p className="mt-1 text-xs text-slate-400">Tournament overseas limit</p>
            </GlassPanel>

            <GlassPanel accent="obsidian" className="p-5">
              <div className="flex items-center justify-between text-xs text-slate-300">
                <span>Authorized Franchise Users</span>
                <Users className="h-4 w-4 text-[#D4AF37]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-white">
                <AnimatedNumber value={members.length} />
              </p>
              <p className="mt-1 text-xs text-slate-400 truncate">
                {members.map((m) => m.displayName).join(', ') || 'Multi-owner ready'}
              </p>
            </GlassPanel>
          </div>

          {/* Live Auction Bidding Panel */}
          {auction && auction.status === 'live' && currentAuctionPlayer && (
            <AnimatePresence mode="wait">
              <motion.div
                key={currentAuctionPlayer.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2 }}
              >
                <GlassPanel accent="gold" className="p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
                        <svg className="h-14 w-14 -rotate-90" viewBox="0 0 56 56">
                          <circle
                            cx="28"
                            cy="28"
                            r="22"
                            fill="none"
                            stroke="rgba(255,255,255,0.1)"
                            strokeWidth="4"
                          />
                          <circle
                            cx="28"
                            cy="28"
                            r="22"
                            fill="none"
                            stroke={countdownSec <= 5 && countdownSec > 0 ? '#F43F5E' : '#F3D37A'}
                            strokeWidth="4"
                            strokeLinecap="round"
                            strokeDasharray={ringCircumference}
                            strokeDashoffset={ringCircumference * (1 - countdownRatio)}
                          />
                        </svg>
                        <span className="absolute font-mono-tabular text-xs font-bold text-white">
                          {countdownSec}s
                        </span>
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-[#F4D576] uppercase flex items-center gap-1.5">
                          <Gavel className="h-3.5 w-3.5" />
                          Live Lot #{auction.lotNumber}
                        </p>
                        <h2 className="mt-0.5 font-display text-xl sm:text-2xl font-bold text-white">
                          {currentAuctionPlayer.fullName} ({formatRoleLabel(currentAuctionPlayer.role)})
                        </h2>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-slate-400">
                        {t.currentBid}{' '}
                        {auction.highestBidderFranchiseId
                          ? `(${franchiseMap.get(auction.highestBidderFranchiseId)?.shortCode ?? ''})`
                          : '(Opening Base)'}
                      </p>
                      <p className="text-2xl sm:text-3xl font-bold text-[#F4D576]">
                        <AnimatedNumber
                          value={auction.currentBidAmount}
                          formatter={(val) => formatCurrency(val, currency)}
                        />
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={
                        busy ||
                        !canTransmitBid ||
                        auction.highestBidderFranchiseId === activeFranchise.id ||
                        minimumNextBid > activeFranchise.purseRemaining
                      }
                      onClick={() => void handleFranchiseBid(minimumNextBid)}
                      className="gold-metallic-btn min-h-[44px] rounded-xl px-5 text-sm font-bold disabled:opacity-40 whitespace-nowrap"
                    >
                      {auction.highestBidderFranchiseId === activeFranchise.id
                        ? 'You Hold Highest Bid'
                        : `Place Bid ${formatCurrency(minimumNextBid, currency)}`}
                    </button>

                    <input
                      type="number"
                      min={minimumNextBid}
                      step={config.baseBidIncrement}
                      value={customBid}
                      onChange={(e) => setCustomBid(e.target.value)}
                      placeholder={`Custom >= ${minimumNextBid}`}
                      className="w-40 min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-xs text-white font-mono-tabular"
                    />
                    <button
                      type="button"
                      disabled={
                        busy ||
                        !canTransmitBid ||
                        !customBid ||
                        auction.highestBidderFranchiseId === activeFranchise.id
                      }
                      onClick={() => void handleFranchiseBid(Number(customBid))}
                      className="min-h-[44px] rounded-xl border border-white/15 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-40 whitespace-nowrap"
                    >
                      Submit Custom Bid
                    </button>
                  </div>
                </GlassPanel>
              </motion.div>
            </AnimatePresence>
          )}

          {/* Active Draft Turn Picker */}
          {activeDraftRound && (
            <GlassPanel accent="obsidian" className="p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shuffle className="h-5 w-5 text-[#D4AF37]" />
                  <h2 className="font-display text-lg font-semibold text-white">
                    Draft Round #{activeDraftRound.roundNumber}
                  </h2>
                </div>
                <span className="text-xs font-semibold text-[#F4D576]">
                  {isMyDraftTurn
                    ? 'IT IS YOUR TURN TO PICK'
                    : `Current Turn: ${
                        franchiseMap.get(
                          activeDraftRound.franchiseOrder[activeDraftRound.currentTurnIndex]
                        )?.name ?? 'Waiting'
                      }`}
                </span>
              </div>

              {isMyDraftTurn && (
                <div className="max-h-56 space-y-2 overflow-y-auto pt-2 pr-1">
                  {draftEligiblePlayers.slice(0, 25).map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-[#050A14]/80 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-white">{p.fullName}</p>
                        <p className="text-slate-400">
                          {formatRoleLabel(p.role)} · {p.nationality} · Price{' '}
                          {formatCurrency(p.basePrice, currency)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy || !canTransmitBid}
                        onClick={() => void handleDraftPick(p)}
                        className="gold-metallic-btn min-h-[38px] rounded-lg px-3.5 font-semibold disabled:opacity-40"
                      >
                        Draft Player
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </GlassPanel>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Role-Based Squad Quota & League Purse Radar */}
            <div className="lg:col-span-5 space-y-6">
              <GlassPanel accent="obsidian" className="p-6">
                <h2 className="font-display text-lg font-semibold text-white">
                  Squad Role Quotas &amp; Needs
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Tracked against configured tournament role minimums
                </p>
                <div className="mt-5 space-y-4">
                  {ROLE_LABELS.map((item) => {
                    const count = quotaAnalysis.counts[item.role];
                    const target = config.roleQuotas[item.role];
                    const gap = quotaAnalysis.gaps[item.role];
                    const pct = target > 0 ? Math.min(100, Math.round((count / target) * 100)) : 100;
                    return (
                      <div key={item.role}>
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-white">{item.label}</span>
                          <span className="font-mono-tabular text-slate-300">
                            {count} / {target} {gap > 0 ? `· Need ${gap}` : '· Met'}
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#B48A1E] to-[#F3D37A] transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </GlassPanel>

              {purseComparisonItems.length > 0 && (
                <GlassPanel accent="obsidian" className="p-6 space-y-4">
                  <h2 className="font-display text-base font-semibold text-white">
                    League Purse Landscape
                  </h2>
                  <PurseAllocationChart
                    items={purseComparisonItems}
                    formatVal={(val) => formatCurrency(val, currency)}
                  />
                </GlassPanel>
              )}
            </div>

            {/* Current Squad Roster */}
            <GlassPanel accent="obsidian" className="lg:col-span-7 p-6">
              <h2 className="font-display text-lg font-semibold text-white">
                Squad Roster ({squadPlayers.length})
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Acquired via open auction, draft, or retention ({franchisePurchases.length} ledger
                records)
              </p>
              <div className="mt-4">
                {squadPlayers.length === 0 ? (
                  <EmptyState
                    title="Squad Roster Empty"
                    description="No players have been acquired by this franchise yet."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-white/10 text-slate-400">
                        <tr>
                          <th className="py-2 pr-3 font-medium">Player</th>
                          <th className="py-2 pr-3 font-medium">Category</th>
                          <th className="py-2 pr-3 font-medium">Origin</th>
                          <th className="py-2 pr-3 font-medium">Type</th>
                          <th className="py-2 text-right font-medium">Price</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {squadPlayers.map(({ entry, player }) => (
                          <tr key={entry.playerId} className="hover:bg-white/[0.02]">
                            <td className="py-2.5 pr-3 font-medium text-white">
                              {player?.fullName}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-300">
                              {player ? formatRoleLabel(player.role) : '-'}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-300">
                              {player?.isOverseas ? 'Overseas' : 'Domestic'}
                            </td>
                            <td className="py-2.5 pr-3 capitalize text-slate-300">
                              {entry.acquisitionType}
                            </td>
                            <td className="py-2.5 text-right font-mono-tabular font-semibold text-[#F4D576]">
                              {formatCurrency(entry.acquiredPrice, currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </GlassPanel>
          </div>

          {/* Franchise Fixtures */}
          <GlassPanel accent="obsidian" className="p-6">
            <h2 className="font-display text-lg font-semibold text-white">Franchise Fixtures</h2>
            <div className="mt-4">
              {franchiseFixtures.length === 0 ? (
                <EmptyState
                  icon={<Calendar className="h-5 w-5" />}
                  title="No Fixtures Assigned"
                  description="Match schedule entries for this franchise will appear here once fixtures are generated."
                />
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {franchiseFixtures.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-xl border border-white/10 bg-[#050A14]/70 p-4 text-sm"
                    >
                      <p className="text-xs font-medium text-[#F4D576]">
                        Match #{m.matchNumber} · {formatRoleLabel(m.stage)} ·{' '}
                        {formatRoleLabel(m.status)}
                      </p>
                      <p className="mt-1 font-display font-semibold text-white">
                        {franchiseMap.get(m.homeFranchiseId)?.shortCode ?? m.homeFranchiseId} vs{' '}
                        {franchiseMap.get(m.awayFranchiseId)?.shortCode ?? m.awayFranchiseId}
                      </p>
                      <p className="mt-1 text-xs text-slate-300">
                        {m.venue} · {m.scheduledAt}
                      </p>
                      {m.resultSummary && (
                        <p className="mt-1.5 text-xs font-medium text-emerald-300">
                          {m.resultSummary}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </GlassPanel>
        </>
      )}
    </div>
  );
};
