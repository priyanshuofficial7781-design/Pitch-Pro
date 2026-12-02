/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Gavel, Pause, Play, RefreshCw, Shield, Shuffle } from 'lucide-react';
import { normalizeTournamentConfig } from '../../domain/tournamentConfig';
import {
  publishRandomDraftRoundOrder,
  reopenPlayerWithAudit,
  retainPlayerForFranchise,
  setDraftRoundPauseState,
  startNextAuctionRound,
  updateAuctionControlState,
} from '../../services/rtdb';
import type {
  AuctionSession,
  DraftOrderRound,
  Franchise,
  Player,
  PurchaseRecord,
  RetentionRecord,
  Tournament,
  UserProfile,
} from '../../types/pitchpro';
import {
  EmptyState,
  GlassPanel,
  formatCurrency,
  formatRoleLabel,
} from '../ui/BroadcastPrimitives';

interface Props {
  tournament: Tournament;
  franchises: Franchise[];
  players: Player[];
  auction: AuctionSession | null;
  draftRounds: Record<string, DraftOrderRound>;
  retentions: RetentionRecord[];
  purchases: PurchaseRecord[];
  profile: UserProfile;
  busy: boolean;
  runAction: (fn: () => Promise<void>, successMessage?: string) => Promise<void>;
}

export const AdminAuctionDraftPanel: React.FC<Props> = ({
  tournament,
  franchises,
  players,
  auction,
  draftRounds,
  retentions,
  purchases,
  profile,
  busy,
  runAction,
}) => {
  const config = normalizeTournamentConfig(tournament.config);
  const currency = config.currencyCode;

  // Retention state
  const [retFranchiseId, setRetFranchiseId] = useState(franchises[0]?.id ?? '');
  const [retPlayerId, setRetPlayerId] = useState('');
  const [retPrice, setRetPrice] = useState(config.baseBidIncrement * 2);

  // Draft round selector
  const [draftRoundNum, setDraftRoundNum] = useState(1);

  // Pool filter & reopen reason
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [reopenReason, setReopenReason] = useState('Administrative correction');

  const franchiseMap = useMemo(() => new Map(franchises.map((f) => [f.id, f])), [franchises]);
  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

  const registeredPlayers = useMemo(
    () =>
      players.filter(
        (p) => p.auctionStatus === 'registered' && p.registrationStatus !== 'rejected'
      ),
    [players]
  );
  const unsoldPlayers = useMemo(
    () => players.filter((p) => p.auctionStatus === 'unsold'),
    [players]
  );
  const filteredPool = useMemo(() => {
    if (statusFilter === 'all') return players;
    return players.filter((p) => p.auctionStatus === statusFilter);
  }, [players, statusFilter]);

  const activeDraftRound = draftRounds[`round_${draftRoundNum}`] ?? draftRounds[String(draftRoundNum)] ?? null;
  const currentTurnFranchiseId =
    activeDraftRound && activeDraftRound.currentTurnIndex < activeDraftRound.franchiseOrder.length
      ? activeDraftRound.franchiseOrder[activeDraftRound.currentTurnIndex]
      : null;

  const handleRetain = (e: React.FormEvent) => {
    e.preventDefault();
    const targetF = franchises.find((f) => f.id === (retFranchiseId || franchises[0]?.id));
    const targetP = players.find((p) => p.id === (retPlayerId || registeredPlayers[0]?.id));
    if (!targetF || !targetP) return;
    const currentRetainedCount = retentions.filter((r) => r.franchiseId === targetF.id).length;

    void runAction(
      () =>
        retainPlayerForFranchise({
          tournament,
          franchise: targetF,
          player: targetP,
          retainedPrice: Number(retPrice),
          currentRetainedCount,
          actor: profile,
        }),
      `Retained ${targetP.fullName} for ${targetF.shortCode}.`
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Auction Lifecycle & Unsold Re-Entry */}
        <GlassPanel accent="gold" className="lg:col-span-6 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Gavel className="h-5 w-5 text-[#D4AF37]" />
              <h2 className="font-display text-lg font-semibold text-white">
                Auction Mode &amp; Round Governance
              </h2>
            </div>
            <span className="text-xs font-semibold text-[#F2CF66] uppercase">
              {auction?.status ?? 'idle'} · Round {auction?.roundNumber ?? 1}
            </span>
          </div>

          <p className="text-xs text-slate-300">
            Configured mode: <strong className="text-white">{formatRoleLabel(config.auctionMode)}</strong> ·
            Countdown <strong className="text-white">{config.bidCountdownSeconds}s</strong> ·
            Increment{' '}
            <strong className="text-white">
              {formatCurrency(config.baseBidIncrement, currency)}
            </strong>
          </p>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () =>
                    updateAuctionControlState(
                      tournament,
                      { status: 'live', mode: config.auctionMode },
                      profile,
                      'Admin started/opened auction session'
                    ),
                  'Auction session set to LIVE.'
                )
              }
              className="gold-metallic-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" /> Start / Live
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () =>
                    updateAuctionControlState(
                      tournament,
                      { status: 'paused', countdownEndsAt: null },
                      profile,
                      'Admin paused auction session'
                    ),
                  'Auction session paused.'
                )
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-semibold text-white"
            >
              <Pause className="h-3.5 w-3.5" /> Pause
            </button>
            <button
              type="button"
              disabled={busy || !config.allowUnsoldReentry || unsoldPlayers.length === 0}
              onClick={() =>
                void runAction(
                  () =>
                    startNextAuctionRound(
                      tournament,
                      unsoldPlayers,
                      (auction?.roundNumber ?? 1) + 1,
                      profile
                    ),
                  `Started Round ${(auction?.roundNumber ?? 1) + 1} with ${unsoldPlayers.length} returning unsold players.`
                )
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-4 text-xs font-semibold text-[#F2CF66] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Re-Enter Unsold ({unsoldPlayers.length})
            </button>
          </div>
        </GlassPanel>

        {/* Player Retention */}
        <GlassPanel accent="obsidian" className="lg:col-span-6 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-[#D4AF37]" />
            <h2 className="font-display text-lg font-semibold text-white">
              Pre-Auction Player Retention
            </h2>
          </div>
          {!config.allowPlayerRetention ? (
            <p className="text-xs text-slate-400">
              Player retention is disabled in this tournament&apos;s configuration.
            </p>
          ) : (
            <form onSubmit={handleRetain} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <select
                  value={retFranchiseId || franchises[0]?.id || ''}
                  onChange={(e) => setRetFranchiseId(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                >
                  {franchises.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.shortCode} (Purse {formatCurrency(f.purseRemaining, currency)})
                    </option>
                  ))}
                </select>
                <select
                  value={retPlayerId || registeredPlayers[0]?.id || ''}
                  onChange={(e) => setRetPlayerId(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                >
                  {registeredPlayers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} ({formatRoleLabel(p.role)})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={retPrice}
                  onChange={(e) => setRetPrice(Number(e.target.value))}
                  className="min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white font-mono-tabular"
                />
              </div>
              <button
                type="submit"
                disabled={busy || franchises.length === 0 || registeredPlayers.length === 0}
                className="gold-metallic-btn min-h-[42px] rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
              >
                Retain Player (Max {config.maxRetentionsPerFranchise}/Franchise)
              </button>
            </form>
          )}
        </GlassPanel>
      </div>

      {/* Player Draft Round Order Control */}
      <GlassPanel accent="obsidian" className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shuffle className="h-5 w-5 text-[#D4AF37]" />
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Player Draft Order &amp; Round Control
              </h2>
              <p className="text-xs text-slate-400">
                Publish a randomized franchise pick order before a round begins. Order locks
                automatically once picks start.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={draftRoundNum}
              onChange={(e) => setDraftRoundNum(Number(e.target.value))}
              className="min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  Draft Round #{n}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={busy || franchises.length < 2}
              onClick={() =>
                void runAction(
                  () =>
                    publishRandomDraftRoundOrder(
                      tournament.id,
                      draftRoundNum,
                      franchises,
                      profile
                    ).then(() => undefined),
                  `Published randomized Draft Round #${draftRoundNum} order.`
                )
              }
              className="gold-metallic-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
            >
              <Shuffle className="h-3.5 w-3.5" /> Publish Random Order
            </button>

            {activeDraftRound && activeDraftRound.status !== 'completed' && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () =>
                      setDraftRoundPauseState(
                        tournament.id,
                        draftRoundNum,
                        activeDraftRound.status !== 'paused',
                        profile
                      ),
                    activeDraftRound.status === 'paused' ? 'Draft resumed.' : 'Draft paused.'
                  )
                }
                className="min-h-[40px] rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-semibold text-white"
              >
                {activeDraftRound.status === 'paused' ? 'Resume Draft' : 'Pause Draft'}
              </button>
            )}
          </div>
        </div>

        {activeDraftRound ? (
          <div className="space-y-3">
            <p className="text-xs text-slate-300">
              Status: <strong className="text-[#F2CF66] uppercase">{activeDraftRound.status}</strong> ·{' '}
              {activeDraftRound.seedNote}
              {currentTurnFranchiseId
                ? ` · Current Turn: ${franchiseMap.get(currentTurnFranchiseId)?.name ?? currentTurnFranchiseId}`
                : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              {activeDraftRound.franchiseOrder.map((fId, idx) => {
                const picked = activeDraftRound.selections?.[`pick_${idx}`];
                const isTurn = idx === activeDraftRound.currentTurnIndex && activeDraftRound.status === 'active';
                return (
                  <div
                    key={`${fId}_${idx}`}
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      isTurn
                        ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-white'
                        : picked
                          ? 'border-emerald-500/35 bg-emerald-950/25 text-emerald-200'
                          : 'border-white/10 bg-white/[0.03] text-slate-300'
                    }`}
                  >
                    #{idx + 1} {franchiseMap.get(fId)?.shortCode ?? fId}
                    {picked
                      ? ` → ${playerMap.get(picked.playerId)?.fullName ?? picked.playerId}`
                      : ''}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-400">
            No draft order published for Round #{draftRoundNum} yet.
          </p>
        )}
      </GlassPanel>

      {/* Auction Pool Filter + Reopen Correction + Purchase History */}
      <GlassPanel accent="obsidian" className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-white">
            Auction Pool &amp; Purchase History ({purchases.filter((p) => p.status === 'active').length} active)
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              placeholder="Audit reason for reopen"
              className="min-h-[38px] rounded-lg border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="min-h-[38px] rounded-lg border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
            >
              <option value="all">All Statuses ({players.length})</option>
              <option value="registered">Registered</option>
              <option value="on_block">On Block</option>
              <option value="sold">Sold</option>
              <option value="unsold">Unsold</option>
              <option value="retained">Retained</option>
              <option value="withdrawn">Withdrawn</option>
            </select>
          </div>
        </div>

        {filteredPool.length === 0 ? (
          <EmptyState
            title="No Players Match Filter"
            description="Adjust the status filter or register players in Players & PDF Import."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/10 text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Player</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Franchise / Price</th>
                  <th className="py-2 text-right">Correction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredPool.slice(0, 40).map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 font-medium text-white">{p.fullName}</td>
                    <td className="py-2.5 pr-3 text-slate-300">{formatRoleLabel(p.role)}</td>
                    <td className="py-2.5 pr-3 capitalize text-[#F2CF66]">{p.auctionStatus}</td>
                    <td className="py-2.5 pr-3 font-mono-tabular text-slate-300">
                      {p.soldToFranchiseId
                        ? `${franchiseMap.get(p.soldToFranchiseId)?.shortCode ?? p.soldToFranchiseId} · ${formatCurrency(p.soldPrice ?? 0, currency)}`
                        : `Base ${formatCurrency(p.basePrice, currency)}`}
                    </td>
                    <td className="py-2.5 text-right">
                      {(p.auctionStatus === 'sold' ||
                        p.auctionStatus === 'unsold' ||
                        p.auctionStatus === 'withdrawn') && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(
                              () =>
                                reopenPlayerWithAudit({
                                  tournamentId: tournament.id,
                                  player: p,
                                  reason: reopenReason,
                                  actor: profile,
                                }),
                              `Reopened ${p.fullName} (audit recorded).`
                            )
                          }
                          className="text-[#F2CF66] hover:underline"
                        >
                          Reopen Lot
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassPanel>
    </div>
  );
};
