/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Gavel,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Shuffle,
  Sparkles,
  TimerReset,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import auctionStageImg from '../assets/images/auction_arena_stage_1796154148339.jpg';
import {
  AnimatedNumber,
  AuctionSpotlightSkeleton,
  EmptyState,
  ErrorBanner,
  GlassPanel,
  RoleHeroBanner,
  formatCurrency,
  formatRoleLabel,
} from '../components/ui/BroadcastPrimitives';
import { PurseAllocationChart } from '../components/ui/PremiumCharts';
import { useAuth } from '../contexts/AuthContext';
import { getMinimumNextBid, validateBidPlacement } from '../domain/auctionEngine';
import { normalizeTournamentConfig } from '../domain/tournamentConfig';
import { useConnectionStatus } from '../hooks/useConnectionStatus';
import { TRANSLATIONS } from '../i18n/translations';
import { isFirebaseConfigured } from '../lib/firebase';
import {
  finalizePlayerSale,
  markPlayerAuctionOutcome,
  placeOpenBid,
  publishRandomDraftRoundOrder,
  reopenPlayerWithAudit,
  selectPlayerForAuctionBlock,
  setDraftRoundPauseState,
  startNextAuctionRound,
  subscribeCollection,
  subscribeValue,
  updateAuctionControlState,
} from '../services/rtdb';
import type {
  AuctionSession,
  BidRecord,
  DraftOrderRound,
  Franchise,
  Player,
  PlayerRole,
  PurchaseRecord,
  SquadEntry,
  Tournament,
} from '../types/pitchpro';

export const AuctioneerDashboardPage: React.FC = () => {
  const { profile, language } = useAuth();
  const { isOnline, rtdbConnected } = useConnectionStatus();
  const t = TRANSLATIONS[language];

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [auction, setAuction] = useState<AuctionSession | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [franchises, setFranchises] = useState<Franchise[]>([]);
  const [bids, setBids] = useState<BidRecord[]>([]);
  const [squadsByFranchise, setSquadsByFranchise] = useState<
    Record<string, Record<string, SquadEntry>>
  >({});
  const [draftRounds, setDraftRounds] = useState<Record<string, DraftOrderRound>>({});
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Selection & Controls state
  const [poolSearch, setPoolSearch] = useState('');
  const [poolRoleFilter, setPoolRoleFilter] = useState<'all' | PlayerRole>('all');
  const [poolSetFilter, setPoolSetFilter] = useState<string>('all');
  const [customBasePrice, setCustomBasePrice] = useState<string>('');
  const [bidFranchiseId, setBidFranchiseId] = useState<string>('');
  const [customBidAmount, setCustomBidAmount] = useState<string>('');
  const [reopenReason, setReopenReason] = useState('Auctioneer lot correction');

  const canTransmitAuction = isOnline && (!isFirebaseConfigured || rtdbConnected);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 400);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const unsub = subscribeCollection<Tournament>(
      'tournaments',
      (list) => {
        const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
        setTournaments(sorted);
        if (sorted.length > 0 && !selectedTournamentId) {
          const assigned = sorted.find((tr) => profile?.assignedTournamentIds?.[tr.id]);
          setSelectedTournamentId((assigned ?? sorted[0]).id);
        }
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      }
    );
    return () => unsub();
  }, [selectedTournamentId, profile?.assignedTournamentIds]);

  useEffect(() => {
    if (!selectedTournamentId) return;
    const onSubError = (err: Error) => setError(err.message);
    const subs = [
      subscribeValue<AuctionSession>(`auctions/${selectedTournamentId}`, setAuction, onSubError),
      subscribeCollection<Player>(`players/${selectedTournamentId}`, setPlayers, onSubError),
      subscribeCollection<Franchise>(
        `franchises/${selectedTournamentId}`,
        setFranchises,
        onSubError
      ),
      subscribeCollection<BidRecord>(
        `bids/${selectedTournamentId}`,
        (list) => setBids([...list].sort((a, b) => b.timestamp - a.timestamp)),
        onSubError
      ),
      subscribeValue<Record<string, Record<string, SquadEntry>>>(
        `squads/${selectedTournamentId}`,
        (v) => setSquadsByFranchise(v ?? {}),
        onSubError
      ),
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
  }, [selectedTournamentId]);

  const activeTournament = useMemo(
    () => tournaments.find((item) => item.id === selectedTournamentId) ?? null,
    [tournaments, selectedTournamentId]
  );
  const config = useMemo(
    () => normalizeTournamentConfig(activeTournament?.config),
    [activeTournament]
  );
  const currency = config.currencyCode;

  const isAssignedOfficial = useMemo(() => {
    if (!profile || !activeTournament) return false;
    if (profile.role === 'admin') return true;
    return Boolean(profile.assignedTournamentIds?.[activeTournament.id]);
  }, [profile, activeTournament]);

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const franchiseMap = useMemo(() => new Map(franchises.map((f) => [f.id, f])), [franchises]);

  const currentPlayer = useMemo(() => {
    if (!auction?.currentPlayerId) return null;
    return playerMap.get(auction.currentPlayerId) ?? null;
  }, [auction, playerMap]);

  const highestBidder = useMemo(() => {
    if (!auction?.highestBidderFranchiseId) return null;
    return franchiseMap.get(auction.highestBidderFranchiseId) ?? null;
  }, [auction, franchiseMap]);

  const remainingSeconds = useMemo(() => {
    if (!auction?.countdownEndsAt) return 0;
    return Math.max(0, Math.ceil((auction.countdownEndsAt - nowMs) / 1000));
  }, [auction?.countdownEndsAt, nowMs]);

  const sets = useMemo(
    () => Array.from(new Set(players.map((p) => p.marqueeSet).filter(Boolean))),
    [players]
  );

  const eligiblePool = useMemo(() => {
    const q = poolSearch.trim().toLowerCase();
    return players.filter((p) => {
      if (p.auctionStatus !== 'registered' || p.registrationStatus === 'rejected') return false;
      if (p.registrationStatus === 'pending') return false;
      if (poolRoleFilter !== 'all' && p.role !== poolRoleFilter) return false;
      if (poolSetFilter !== 'all' && p.marqueeSet !== poolSetFilter) return false;
      if (q && !p.fullName.toLowerCase().includes(q) && !(p.playerCode ?? '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [players, poolSearch, poolRoleFilter, poolSetFilter]);

  const soldCount = useMemo(
    () => players.filter((p) => p.auctionStatus === 'sold' || p.auctionStatus === 'retained').length,
    [players]
  );
  const unsoldPlayers = useMemo(
    () => players.filter((p) => p.auctionStatus === 'unsold'),
    [players]
  );
  const reopenablePlayers = useMemo(
    () =>
      players.filter(
        (p) =>
          p.auctionStatus === 'sold' ||
          p.auctionStatus === 'unsold' ||
          p.auctionStatus === 'withdrawn'
      ),
    [players]
  );

  const minimumNextBid = useMemo(() => {
    if (!auction || !currentPlayer) return 0;
    return getMinimumNextBid(auction, currentPlayer, config);
  }, [auction, currentPlayer, config]);

  const currentPlayerBids = useMemo(() => {
    if (!currentPlayer) return bids.slice(0, 12);
    return bids.filter((b) => b.playerId === currentPlayer.id);
  }, [bids, currentPlayer]);

  const activeDraftRounds = useMemo(
    () => Object.values(draftRounds).sort((a, b) => a.roundNumber - b.roundNumber),
    [draftRounds]
  );

  const purseChartItems = useMemo(
    () =>
      franchises.map((f) => {
        const squadCount = Object.keys(squadsByFranchise[f.id] ?? {}).length;
        return {
          label: f.shortCode,
          sublabel: `${squadCount}/${f.maxSquadSize} squad`,
          spent: Math.max(0, f.purseTotal - f.purseRemaining),
          remaining: f.purseRemaining,
          cap: f.purseTotal || config.franchisePurseCap,
        };
      }),
    [franchises, squadsByFranchise, config.franchisePurseCap]
  );

  const runAuctionAction = async (fn: () => Promise<void>, successMessage?: string) => {
    if (!canTransmitAuction) {
      setError('Real-time connection to Firebase is required before transmitting auction actions.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await fn();
      if (successMessage) setNotice(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auction operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceBidOnBehalf = (franchiseId: string, amountOverride?: number) => {
    if (!profile || !activeTournament || !currentPlayer) return;
    if (!canTransmitAuction) {
      setError('Cannot accept live bids while offline or reconnecting to Firebase.');
      return;
    }
    const franchise = franchiseMap.get(franchiseId) ?? null;
    if (!franchise) return;
    const amount = amountOverride ?? (Number(customBidAmount) || minimumNextBid);
    const franchiseSquad = Object.values(squadsByFranchise[franchise.id] ?? {});

    const check = validateBidPlacement({
      auction,
      player: currentPlayer,
      franchise,
      bidAmount: amount,
      franchiseSquad,
      playerMap,
      config,
    });
    if (!check.valid) {
      setError(check.reason ?? 'Bid violates auction rules.');
      return;
    }

    void runAuctionAction(
      () =>
        placeOpenBid({
          tournament: activeTournament,
          player: currentPlayer,
          franchise,
          bidAmount: amount,
          franchiseSquad,
          playerMap,
          actor: profile,
        }),
      `${franchise.shortCode} bid ${formatCurrency(amount, currency)} on ${currentPlayer.fullName}.`
    );
  };

  const countdownRatio =
    config.bidCountdownSeconds > 0
      ? Math.min(1, Math.max(0, remainingSeconds / config.bidCountdownSeconds))
      : 0;
  const ringCircumference = 2 * Math.PI * 24;

  return (
    <div className="space-y-6">
      <RoleHeroBanner
        compact
        kicker="Auctioneer Command Desk"
        title={t.auctionUpdates}
        subtitle="Govern lot selection, countdown clocks, franchise bids, atomic hammer sales, unsold re-entry, and draft order."
        imageSrc={auctionStageImg}
        imageAlt="International cricket auction podium"
        rightSlot={
          tournaments.length > 0 ? (
            <select
              value={selectedTournamentId}
              onChange={(e) => setSelectedTournamentId(e.target.value)}
              className="min-h-[44px] rounded-xl border border-[#D4AF37]/35 bg-[#050A14]/90 px-4 text-sm font-medium text-white focus:border-[#D4AF37] focus:outline-none"
            >
              {tournaments.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({item.format})
                </option>
              ))}
            </select>
          ) : null
        }
      />

      {!canTransmitAuction && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-amber-400/40 bg-amber-950/55 px-4 py-3 text-xs font-medium text-amber-100"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-amber-300" />
          <span>
            Live connection paused ({!isOnline ? 'Offline' : 'Connecting to Firebase RTDB'}). Bidding
            and hammer controls are locked to prevent out-of-sync purse writes.
          </span>
        </div>
      )}

      {/* Assignment Notice if non-admin Auctioneer is not yet linked to tournament */}
      {activeTournament && profile && !isAssignedOfficial && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/35 px-4 py-3 text-xs text-amber-100 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-amber-400 shrink-0" />
          <span>
            You are viewing {activeTournament.name} in read-only mode. Ask an Admin to assign your
            account under <strong>Franchises &amp; Accounts → Assign to {activeTournament.shortName}</strong>{' '}
            to unlock Auctioneer writes in Firebase Rules.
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

      {/* Arena Telemetry Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <GlassPanel accent="gold" className="p-4 sm:p-5">
          <p className="text-xs text-[#F4D576]">Session State</p>
          <p className="mt-1 font-display text-2xl font-bold text-white capitalize">
            {auction?.status ?? 'idle'} · R{auction?.roundNumber ?? 1}
          </p>
          <p className="mt-1 text-xs text-slate-300">
            Mode: {formatRoleLabel(config.auctionMode)} · Lot #{auction?.lotNumber ?? 0}
          </p>
        </GlassPanel>

        <GlassPanel accent="obsidian" className="p-4 sm:p-5">
          <p className="text-xs text-slate-400">{t.currentBid}</p>
          <p className="mt-1 text-2xl sm:text-3xl font-bold text-white">
            <AnimatedNumber
              value={auction?.currentBidAmount ?? 0}
              formatter={(val) => formatCurrency(val, currency)}
            />
          </p>
          <p className="mt-1 text-xs text-[#F4D576] truncate">
            {highestBidder ? `Leading: ${highestBidder.name}` : 'No bid placed'}
          </p>
        </GlassPanel>

        <GlassPanel accent="obsidian" className="p-4 sm:p-5 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-400">{t.countdown}</p>
            <p
              className={`mt-1 font-mono-tabular text-3xl font-bold ${
                remainingSeconds <= 5 && remainingSeconds > 0 ? 'text-rose-400' : 'text-white'
              }`}
            >
              {String(remainingSeconds).padStart(2, '0')}s
            </p>
            <p className="mt-1 text-xs text-slate-300">
              Inc: {formatCurrency(config.baseBidIncrement, currency)}
            </p>
          </div>
          <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
            <svg className="h-14 w-14 -rotate-90" viewBox="0 0 60 60">
              <circle
                cx="30"
                cy="30"
                r="24"
                fill="none"
                stroke="rgba(255,255,255,0.1)"
                strokeWidth="4"
              />
              <circle
                cx="30"
                cy="30"
                r="24"
                fill="none"
                stroke={remainingSeconds <= 5 && remainingSeconds > 0 ? '#F43F5E' : '#F3D37A'}
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringCircumference * (1 - countdownRatio)}
              />
            </svg>
          </div>
        </GlassPanel>

        <GlassPanel accent="obsidian" className="p-4 sm:p-5">
          <p className="text-xs text-slate-400">Pool Summary</p>
          <p className="mt-1 font-mono-tabular text-lg font-bold text-white">
            <AnimatedNumber value={soldCount} /> {t.soldCount} ·{' '}
            <AnimatedNumber value={unsoldPlayers.length} /> {t.unsoldCount}
          </p>
          <p className="mt-1 text-xs text-slate-300">
            <AnimatedNumber value={eligiblePool.length} /> approved available
          </p>
        </GlassPanel>
      </div>

      {loading ? (
        <AuctionSpotlightSkeleton />
      ) : !activeTournament || !profile ? (
        <EmptyState
          icon={<Gavel className="h-5 w-5" />}
          title="No Tournament Configured"
          description="Create a tournament and approve players in the Admin console before opening the auction podium."
        />
      ) : (
        <>
          {/* Master Auction Controls Strip */}
          <GlassPanel accent="obsidian" className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || !isAssignedOfficial || !canTransmitAuction}
                onClick={() =>
                  void runAuctionAction(
                    () =>
                      updateAuctionControlState(
                        activeTournament,
                        {
                          status: 'live',
                          mode: config.auctionMode,
                          countdownEndsAt: auction?.currentPlayerId
                            ? Date.now() + config.bidCountdownSeconds * 1000
                            : null,
                        },
                        profile,
                        'Auctioneer started/resumed live auction'
                      ),
                    'Auction is now LIVE.'
                  )
                }
                className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />{' '}
                {auction?.status === 'paused' ? t.resumeAuction : t.startAuction}
              </button>

              <button
                type="button"
                disabled={busy || !isAssignedOfficial || !canTransmitAuction}
                onClick={() =>
                  void runAuctionAction(
                    () =>
                      updateAuctionControlState(
                        activeTournament,
                        { status: 'paused', countdownEndsAt: null },
                        profile,
                        'Auctioneer paused auction'
                      ),
                    'Auction paused.'
                  )
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
              >
                <Pause className="h-3.5 w-3.5" /> {t.pauseAuction}
              </button>

              <button
                type="button"
                disabled={busy || !isAssignedOfficial || !currentPlayer || !canTransmitAuction}
                onClick={() =>
                  void runAuctionAction(
                    () =>
                      updateAuctionControlState(
                        activeTournament,
                        {
                          countdownEndsAt: Date.now() + config.bidCountdownSeconds * 1000,
                        },
                        profile,
                        `Reset countdown to ${config.bidCountdownSeconds}s`
                      ),
                    `Countdown reset to ${config.bidCountdownSeconds}s.`
                  )
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-3.5 text-xs font-semibold text-[#F4D576] hover:bg-[#D4AF37]/25 disabled:opacity-50 whitespace-nowrap"
              >
                <TimerReset className="h-3.5 w-3.5" /> Reset Timer ({config.bidCountdownSeconds}s)
              </button>

              <button
                type="button"
                disabled={
                  busy ||
                  !isAssignedOfficial ||
                  !canTransmitAuction ||
                  !config.allowUnsoldReentry ||
                  unsoldPlayers.length === 0
                }
                onClick={() =>
                  void runAuctionAction(
                    () =>
                      startNextAuctionRound(
                        activeTournament,
                        unsoldPlayers,
                        (auction?.roundNumber ?? 1) + 1,
                        profile
                      ),
                    `Started Re-Entry Round ${(auction?.roundNumber ?? 1) + 1} with ${unsoldPlayers.length} unsold player(s).`
                  )
                }
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5 text-[#D4AF37]" /> Unsold Re-Entry (
                {unsoldPlayers.length})
              </button>
            </div>

            <button
              type="button"
              disabled={busy || !isAssignedOfficial || Boolean(currentPlayer) || !canTransmitAuction}
              onClick={() =>
                void runAuctionAction(
                  () =>
                    updateAuctionControlState(
                      activeTournament,
                      { status: 'completed', countdownEndsAt: null },
                      profile,
                      'Marked auction session completed'
                    ),
                  'Auction marked Completed.'
                )
              }
              className="min-h-[44px] rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-medium text-slate-200 hover:text-white disabled:opacity-40 whitespace-nowrap"
            >
              Complete Auction
            </button>
          </GlassPanel>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Active Block + Bidding & Hammer Controls */}
            <GlassPanel accent="gold" className="lg:col-span-7 p-6 space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-white">
                  Active Player Block &amp; Hammer Controls
                </h2>
                {currentPlayer && (
                  <span className="font-mono-tabular text-xs font-semibold text-[#F4D576]">
                    Next Min Bid: {formatCurrency(minimumNextBid, currency)}
                  </span>
                )}
              </div>

              {!currentPlayer ? (
                <EmptyState
                  icon={<Gavel className="h-5 w-5" />}
                  title="No Player on the Block"
                  description="Select an approved player from the Eligible Pool to open bidding."
                />
              ) : (
                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentPlayer.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.22 }}
                    className="space-y-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#D4AF37]/25 bg-[#050A14]/85 p-4">
                      <div className="flex items-center gap-4">
                        {currentPlayer.photoDataUrl ? (
                          <img
                            src={currentPlayer.photoDataUrl}
                            alt={currentPlayer.fullName}
                            className="h-16 w-16 rounded-2xl object-cover border border-[#D4AF37]/45 shrink-0"
                          />
                        ) : (
                          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-[#D4AF37]/30 bg-[#0A1324] text-[#F4D576]">
                            <Sparkles className="h-6 w-6" />
                          </div>
                        )}
                        <div>
                          <p className="text-xs text-[#F4D576]">
                            Lot #{auction?.lotNumber ?? 1} ·{' '}
                            {currentPlayer.playerCode ?? currentPlayer.id.slice(-6)} ·{' '}
                            {currentPlayer.marqueeSet}
                          </p>
                          <h3 className="mt-0.5 font-display text-2xl font-bold text-white">
                            {currentPlayer.fullName}
                          </h3>
                          <p className="mt-1 text-xs text-slate-300">
                            {formatRoleLabel(currentPlayer.role)} · {currentPlayer.nationality} ·{' '}
                            {formatRoleLabel(currentPlayer.battingStyle)} ·{' '}
                            {formatRoleLabel(currentPlayer.bowlingStyle)}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-slate-400">{t.basePrice}</p>
                        <p className="font-mono-tabular text-xl font-bold text-[#F4D576]">
                          {formatCurrency(currentPlayer.basePrice, currency)}
                        </p>
                      </div>
                    </div>

                    {/* Quick Franchise Bid Buttons */}
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-300">
                        Accept Bid ({formatCurrency(minimumNextBid, currency)}) on Behalf of Franchise
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {franchises.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            disabled={
                              busy ||
                              !isAssignedOfficial ||
                              !canTransmitAuction ||
                              auction?.status !== 'live' ||
                              auction?.highestBidderFranchiseId === f.id
                            }
                            onClick={() => handlePlaceBidOnBehalf(f.id, minimumNextBid)}
                            className="min-h-[44px] rounded-xl border border-[#D4AF37]/35 bg-[#D4AF37]/15 px-3.5 text-xs font-semibold text-[#F4D576] hover:bg-[#D4AF37]/25 disabled:opacity-40 whitespace-nowrap"
                          >
                            {f.shortCode} · {formatCurrency(minimumNextBid, currency)}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Custom Bid Entry */}
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={bidFranchiseId || franchises[0]?.id || ''}
                        onChange={(e) => setBidFranchiseId(e.target.value)}
                        className="min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-xs text-white"
                      >
                        {franchises.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name} ({f.shortCode})
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={minimumNextBid}
                        step={config.baseBidIncrement}
                        value={customBidAmount}
                        onChange={(e) => setCustomBidAmount(e.target.value)}
                        placeholder={`Custom >= ${minimumNextBid}`}
                        className="w-40 min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-xs text-white font-mono-tabular"
                      />
                      <button
                        type="button"
                        disabled={
                          busy ||
                          !isAssignedOfficial ||
                          !canTransmitAuction ||
                          franchises.length === 0
                        }
                        onClick={() =>
                          handlePlaceBidOnBehalf(bidFranchiseId || franchises[0]?.id || '')
                        }
                        className="min-h-[44px] rounded-xl border border-white/15 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-50 whitespace-nowrap"
                      >
                        {t.acceptBid}
                      </button>
                    </div>

                    {/* Hammer Actions */}
                    <div className="flex flex-wrap items-center gap-3 border-t border-white/10 pt-4">
                      <button
                        type="button"
                        disabled={
                          busy ||
                          !isAssignedOfficial ||
                          !canTransmitAuction ||
                          !highestBidder ||
                          !auction?.currentBidAmount
                        }
                        onClick={() => {
                          if (!highestBidder || !auction) return;
                          const squad = Object.values(squadsByFranchise[highestBidder.id] ?? {});
                          void runAuctionAction(
                            () =>
                              finalizePlayerSale({
                                tournament: activeTournament,
                                player: currentPlayer,
                                franchise: highestBidder,
                                salePrice: auction.currentBidAmount,
                                franchiseSquad: squad,
                                playerMap,
                                roundNumber: auction.roundNumber,
                                actor: profile,
                              }),
                            `SOLD: ${currentPlayer.fullName} to ${highestBidder.shortCode} for ${formatCurrency(auction.currentBidAmount, currency)}.`
                          );
                        }}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-[#050A14] hover:bg-emerald-400 disabled:opacity-40 whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        {t.markSold}{' '}
                        {highestBidder
                          ? `(${highestBidder.shortCode} · ${formatCurrency(auction?.currentBidAmount ?? 0, currency)})`
                          : ''}
                      </button>

                      <button
                        type="button"
                        disabled={busy || !isAssignedOfficial || !canTransmitAuction}
                        onClick={() =>
                          void runAuctionAction(
                            () =>
                              markPlayerAuctionOutcome(
                                activeTournament.id,
                                currentPlayer,
                                'unsold',
                                profile
                              ),
                            `Marked ${currentPlayer.fullName} UNSOLD.`
                          )
                        }
                        className="min-h-[44px] rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40 whitespace-nowrap"
                      >
                        {t.markUnsold}
                      </button>

                      <button
                        type="button"
                        disabled={busy || !isAssignedOfficial || !canTransmitAuction}
                        onClick={() =>
                          void runAuctionAction(
                            () =>
                              markPlayerAuctionOutcome(
                                activeTournament.id,
                                currentPlayer,
                                'withdrawn',
                                profile
                              ),
                            `Marked ${currentPlayer.fullName} WITHDRAWN.`
                          )
                        }
                        className="min-h-[44px] rounded-xl border border-rose-400/35 bg-rose-500/15 px-4 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-40 whitespace-nowrap"
                      >
                        {t.markWithdrawn}
                      </button>
                    </div>
                  </motion.div>
                </AnimatePresence>
              )}

              {/* Live Bid Feed */}
              <div className="border-t border-white/10 pt-4">
                <p className="text-xs font-semibold text-slate-300">
                  Recent Bid History ({currentPlayerBids.length})
                </p>
                {currentPlayerBids.length === 0 ? (
                  <p className="mt-1.5 text-xs text-slate-400">No bids recorded yet.</p>
                ) : (
                  <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto text-xs pr-1">
                    {currentPlayerBids.slice(0, 15).map((b) => (
                      <div
                        key={b.id}
                        className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2"
                      >
                        <span className="text-white truncate pr-2">
                          <strong className="text-[#F4D576]">
                            {franchiseMap.get(b.franchiseId)?.shortCode ?? b.franchiseId}
                          </strong>{' '}
                          · {playerMap.get(b.playerId)?.fullName ?? b.playerId}
                        </span>
                        <span className="font-mono-tabular font-semibold text-[#F4D576] shrink-0">
                          {formatCurrency(b.amount, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </GlassPanel>

            {/* Right Column: Franchise Purses & Select Next Player */}
            <div className="lg:col-span-5 space-y-6">
              <GlassPanel accent="obsidian" className="p-6">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-semibold text-white">
                    Franchise Purse Readiness
                  </h2>
                  <Users className="h-4 w-4 text-[#D4AF37]" />
                </div>
                <div className="mt-4">
                  {franchises.length === 0 ? (
                    <EmptyState
                      icon={<ShieldCheck className="h-5 w-5" />}
                      title="No Franchises Registered"
                      description="Add franchises in Admin console."
                    />
                  ) : (
                    <PurseAllocationChart
                      items={purseChartItems}
                      formatVal={(val) => formatCurrency(val, currency)}
                    />
                  )}
                </div>
              </GlassPanel>

              {/* Select Next Player from Pool */}
              <GlassPanel accent="obsidian" className="p-6 space-y-3">
                <h2 className="font-display text-lg font-semibold text-white">
                  {t.nextPlayer} ({eligiblePool.length})
                </h2>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={poolSearch}
                    onChange={(e) => setPoolSearch(e.target.value)}
                    placeholder="Search player/code..."
                    className="min-h-[42px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-xs text-white"
                  />
                  <select
                    value={poolRoleFilter}
                    onChange={(e) => setPoolRoleFilter(e.target.value as 'all' | PlayerRole)}
                    className="min-h-[42px] rounded-xl border border-white/15 bg-[#050A14] px-2 text-xs text-white"
                  >
                    <option value="all">All Categories</option>
                    <option value="batter">Batters</option>
                    <option value="bowler">Bowlers</option>
                    <option value="all_rounder">All-Rounders</option>
                    <option value="wicket_keeper">Wicket-Keepers</option>
                  </select>
                  <select
                    value={poolSetFilter}
                    onChange={(e) => setPoolSetFilter(e.target.value)}
                    className="min-h-[42px] rounded-xl border border-white/15 bg-[#050A14] px-2 text-xs text-white"
                  >
                    <option value="all">All Sets</option>
                    {sets.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0}
                    value={customBasePrice}
                    onChange={(e) => setCustomBasePrice(e.target.value)}
                    placeholder="Override Base Price"
                    className="min-h-[42px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-xs text-white font-mono-tabular"
                  />
                </div>

                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {eligiblePool.length === 0 ? (
                    <p className="text-xs text-slate-400">
                      No eligible approved players match current filters.
                    </p>
                  ) : (
                    eligiblePool.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">{p.fullName}</p>
                          <p className="text-slate-400 truncate">
                            {formatRoleLabel(p.role)} · {p.marqueeSet} · Base{' '}
                            {formatCurrency(p.basePrice, currency)}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={
                            busy || !isAssignedOfficial || !canTransmitAuction || Boolean(currentPlayer)
                          }
                          onClick={() =>
                            void runAuctionAction(
                              () =>
                                selectPlayerForAuctionBlock(
                                  activeTournament,
                                  p,
                                  customBasePrice ? Number(customBasePrice) : null,
                                  profile
                                ),
                              `Put ${p.fullName} onto Lot #${(auction?.lotNumber ?? 0) + 1}.`
                            )
                          }
                          className="gold-metallic-btn min-h-[38px] rounded-lg px-3 font-semibold disabled:opacity-40 whitespace-nowrap shrink-0"
                        >
                          Select Lot
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </GlassPanel>
            </div>
          </div>

          {/* Reopen Player & Draft Controls Row */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <GlassPanel accent="obsidian" className="lg:col-span-6 p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-white">
                  {t.reopenPlayer} (Audited)
                </h2>
                <input
                  type="text"
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  placeholder="Reason for reopening"
                  className="min-h-[40px] rounded-lg border border-white/15 bg-[#050A14] px-3 text-xs text-white"
                />
              </div>
              <div className="max-h-56 space-y-1.5 overflow-y-auto text-xs pr-1">
                {reopenablePlayers.length === 0 ? (
                  <p className="text-slate-400">No sold, unsold, or withdrawn players yet.</p>
                ) : (
                  reopenablePlayers.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-lg bg-white/[0.02] px-3 py-2"
                    >
                      <span className="truncate pr-2">
                        <strong className="text-white">{p.fullName}</strong>{' '}
                        <span className="text-[#F4D576] uppercase">({p.auctionStatus})</span>
                      </span>
                      <button
                        type="button"
                        disabled={busy || !isAssignedOfficial || !canTransmitAuction}
                        onClick={() =>
                          void runAuctionAction(
                            () =>
                              reopenPlayerWithAudit({
                                tournamentId: activeTournament.id,
                                player: p,
                                reason: reopenReason,
                                actor: profile,
                              }),
                            `Reopened ${p.fullName} to registered pool.`
                          )
                        }
                        className="inline-flex min-h-[34px] items-center gap-1 text-[#F4D576] hover:underline disabled:opacity-40 whitespace-nowrap"
                      >
                        <RotateCcw className="h-3 w-3" /> Reopen
                      </button>
                    </div>
                  ))
                )}
              </div>
            </GlassPanel>

            <GlassPanel accent="obsidian" className="lg:col-span-6 p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-white">
                  {t.playerDraft} Order &amp; Purchase Log ({purchases.filter((p) => p.status === 'active').length})
                </h2>
                <button
                  type="button"
                  disabled={
                    busy || !isAssignedOfficial || !canTransmitAuction || franchises.length < 2
                  }
                  onClick={() =>
                    void runAuctionAction(
                      () =>
                        publishRandomDraftRoundOrder(
                          activeTournament.id,
                          activeDraftRounds.length + 1,
                          franchises,
                          profile
                        ).then(() => undefined),
                      `Published random Draft Round #${activeDraftRounds.length + 1}.`
                    )
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#D4AF37]/20 border border-[#D4AF37]/40 px-3 text-xs font-semibold text-[#F4D576] disabled:opacity-40 whitespace-nowrap"
                >
                  <Shuffle className="h-3.5 w-3.5" /> New Draft Order
                </button>
              </div>
              {activeDraftRounds.map((dr) => (
                <div
                  key={dr.roundNumber}
                  className="rounded-xl border border-white/10 bg-[#050A14]/80 p-3 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#F4D576]">
                      Round #{dr.roundNumber} · {dr.status.toUpperCase()}
                    </span>
                    {dr.status !== 'completed' && (
                      <button
                        type="button"
                        disabled={busy || !isAssignedOfficial || !canTransmitAuction}
                        onClick={() =>
                          void runAuctionAction(
                            () =>
                              setDraftRoundPauseState(
                                activeTournament.id,
                                dr.roundNumber,
                                dr.status !== 'paused',
                                profile
                              ),
                            dr.status === 'paused' ? 'Draft resumed.' : 'Draft paused.'
                          )
                        }
                        className="text-white underline"
                      >
                        {dr.status === 'paused' ? 'Resume' : 'Pause'}
                      </button>
                    )}
                  </div>
                  <p className="text-slate-300">
                    Order: {dr.franchiseOrder.map((id) => franchiseMap.get(id)?.shortCode ?? id).join(' → ')}
                  </p>
                </div>
              ))}
              <p className="text-[11px] text-slate-400">
                Spark Integrity: Purse deductions and bid increments execute atomically via RTDB{' '}
                <code className="text-[#F4D576]">runTransaction</code> and role-restricted{' '}
                <code className="text-[#F4D576]">database.rules.json</code> without paid Cloud Functions.
              </p>
            </GlassPanel>
          </div>
        </>
      )}
    </div>
  );
};
