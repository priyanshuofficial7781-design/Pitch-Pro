/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  AuctionSession,
  DraftOrderRound,
  Franchise,
  Player,
  PlayerRole,
  SquadEntry,
  TournamentConfig,
} from '../types/pitchpro';
import { normalizeTournamentConfig } from './tournamentConfig';

export interface BidValidationResult {
  valid: boolean;
  reason?: string;
}

export function getMinimumNextBid(
  auction: AuctionSession,
  player: Player,
  config: TournamentConfig
): number {
  const normalized = normalizeTournamentConfig(config);
  if (!auction.highestBidderFranchiseId || auction.currentBidAmount < player.basePrice) {
    return player.basePrice;
  }
  return auction.currentBidAmount + normalized.baseBidIncrement;
}

export function countSquadRoles(
  entries: SquadEntry[],
  playerMap: Map<string, Player>
): Record<PlayerRole, number> & { overseas: number; total: number } {
  const counts = {
    batter: 0,
    bowler: 0,
    all_rounder: 0,
    wicket_keeper: 0,
    overseas: 0,
    total: 0,
  };
  for (const entry of entries) {
    const p = playerMap.get(entry.playerId);
    if (!p) continue;
    counts[p.role] += 1;
    if (p.isOverseas) counts.overseas += 1;
    counts.total += 1;
  }
  return counts;
}

export function validateBidPlacement(params: {
  auction: AuctionSession | null;
  player: Player | null;
  franchise: Franchise | null;
  bidAmount: number;
  franchiseSquad: SquadEntry[];
  playerMap: Map<string, Player>;
  config: TournamentConfig;
}): BidValidationResult {
  const { auction, player, franchise, bidAmount, franchiseSquad, playerMap } = params;
  const config = normalizeTournamentConfig(params.config);

  if (!auction || auction.status !== 'live') {
    return { valid: false, reason: 'Auction bidding is not currently live.' };
  }
  if (!player || auction.currentPlayerId !== player.id) {
    return { valid: false, reason: 'This player is not currently on the auction block.' };
  }
  if (player.registrationStatus === 'rejected' || player.registrationStatus === 'pending') {
    return { valid: false, reason: 'Player registration is not approved for bidding.' };
  }
  if (player.auctionStatus === 'sold' || player.auctionStatus === 'retained' || player.auctionStatus === 'withdrawn') {
    return { valid: false, reason: `Player is already marked ${player.auctionStatus}.` };
  }
  if (!franchise || franchise.status !== 'active') {
    return { valid: false, reason: 'Bidding franchise is inactive or missing.' };
  }
  if (franchiseSquad.some((s) => s.playerId === player.id) || player.soldToFranchiseId === franchise.id) {
    return { valid: false, reason: 'A franchise cannot purchase the same player twice.' };
  }
  if (franchiseSquad.length >= franchise.maxSquadSize || franchiseSquad.length >= config.maxSquadSize) {
    return { valid: false, reason: `${franchise.shortCode} has reached maximum squad capacity.` };
  }

  const squadCounts = countSquadRoles(franchiseSquad, playerMap);
  if (player.isOverseas && squadCounts.overseas >= config.maxOverseasPlayers) {
    return {
      valid: false,
      reason: `${franchise.shortCode} has reached the overseas player cap (${config.maxOverseasPlayers}).`,
    };
  }

  if (!Number.isFinite(bidAmount) || bidAmount <= 0) {
    return { valid: false, reason: 'Bid amount must be positive.' };
  }

  const minNext = getMinimumNextBid(auction, player, config);
  if (bidAmount < minNext) {
    return {
      valid: false,
      reason: `Bid must be at least ${minNext} (base/increment rule).`,
    };
  }

  if (bidAmount > franchise.purseRemaining) {
    return {
      valid: false,
      reason: `Insufficient remaining purse (${franchise.purseRemaining} available).`,
    };
  }

  return { valid: true };
}

export function validateSaleCompletion(params: {
  player: Player | null;
  franchise: Franchise | null;
  salePrice: number;
  franchiseSquad: SquadEntry[];
  playerMap: Map<string, Player>;
  config: TournamentConfig;
}): BidValidationResult {
  const { player, franchise, salePrice, franchiseSquad, playerMap } = params;
  const config = normalizeTournamentConfig(params.config);

  if (!player) return { valid: false, reason: 'No active player selected.' };
  if (player.soldToFranchiseId && player.auctionStatus === 'sold') {
    return { valid: false, reason: 'Player is already sold to a franchise.' };
  }
  if (!franchise) return { valid: false, reason: 'No winning franchise specified.' };
  if (franchiseSquad.some((s) => s.playerId === player.id)) {
    return { valid: false, reason: 'Franchise already holds this player in its squad.' };
  }
  if (franchiseSquad.length >= franchise.maxSquadSize || franchiseSquad.length >= config.maxSquadSize) {
    return { valid: false, reason: 'Franchise squad is already full.' };
  }
  const counts = countSquadRoles(franchiseSquad, playerMap);
  if (player.isOverseas && counts.overseas >= config.maxOverseasPlayers) {
    return { valid: false, reason: 'Franchise overseas limit exceeded.' };
  }
  if (salePrice < player.basePrice || salePrice > franchise.purseRemaining) {
    return { valid: false, reason: 'Sale price violates base price or available purse.' };
  }
  return { valid: true };
}

export function generateRandomDraftOrder(
  franchiseIds: string[],
  rng: () => number = Math.random
): { franchiseOrder: string[]; seedNote: string } {
  const arr = [...franchiseIds];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return {
    franchiseOrder: arr,
    seedNote: `Fisher-Yates randomized ${arr.length} franchises at ${new Date().toISOString()}`,
  };
}

export function validateDraftPick(params: {
  draftRound: DraftOrderRound | null;
  franchise: Franchise | null;
  player: Player | null;
  franchiseSquad: SquadEntry[];
  playerMap: Map<string, Player>;
  config: TournamentConfig;
}): BidValidationResult {
  const { draftRound, franchise, player, franchiseSquad, playerMap } = params;
  const config = normalizeTournamentConfig(params.config);

  if (!draftRound || draftRound.status !== 'active') {
    return { valid: false, reason: 'Draft round is not currently active.' };
  }
  if (!franchise) {
    return { valid: false, reason: 'Franchise not found.' };
  }
  const currentTurnFranchiseId = draftRound.franchiseOrder[draftRound.currentTurnIndex];
  if (currentTurnFranchiseId !== franchise.id) {
    return { valid: false, reason: `It is not ${franchise.shortCode}'s turn in the draft order.` };
  }
  if (!player) {
    return { valid: false, reason: 'Selected player not found.' };
  }
  if (player.auctionStatus !== 'registered' && player.auctionStatus !== 'unsold') {
    return { valid: false, reason: 'Player is no longer available in the draft pool.' };
  }
  if (player.soldToFranchiseId) {
    return { valid: false, reason: 'Player already belongs to a franchise.' };
  }
  const alreadyPicked = Object.values(draftRound.selections ?? {}).some(
    (s) => s.playerId === player.id
  );
  if (alreadyPicked || franchiseSquad.some((s) => s.playerId === player.id)) {
    return { valid: false, reason: 'Duplicate selection blocked: player already drafted.' };
  }
  if (franchiseSquad.length >= franchise.maxSquadSize || franchiseSquad.length >= config.maxSquadSize) {
    return { valid: false, reason: `${franchise.shortCode} has reached max squad size.` };
  }
  const counts = countSquadRoles(franchiseSquad, playerMap);
  if (player.isOverseas && counts.overseas >= config.maxOverseasPlayers) {
    return { valid: false, reason: 'Franchise overseas quota reached.' };
  }
  if (player.basePrice > franchise.purseRemaining) {
    return { valid: false, reason: 'Franchise lacks purse for this player base price.' };
  }
  return { valid: true };
}

export function checkSquadQuotaGaps(
  squadEntries: SquadEntry[],
  playerMap: Map<string, Player>,
  config: TournamentConfig
): {
  met: boolean;
  counts: Record<PlayerRole, number>;
  gaps: Record<PlayerRole, number>;
} {
  const normalized = normalizeTournamentConfig(config);
  const counts = countSquadRoles(squadEntries, playerMap);
  const gaps: Record<PlayerRole, number> = {
    batter: Math.max(0, normalized.roleQuotas.batter - counts.batter),
    bowler: Math.max(0, normalized.roleQuotas.bowler - counts.bowler),
    all_rounder: Math.max(0, normalized.roleQuotas.all_rounder - counts.all_rounder),
    wicket_keeper: Math.max(0, normalized.roleQuotas.wicket_keeper - counts.wicket_keeper),
  };
  return {
    met: Object.values(gaps).every((g) => g === 0),
    counts: {
      batter: counts.batter,
      bowler: counts.bowler,
      all_rounder: counts.all_rounder,
      wicket_keeper: counts.wicket_keeper,
    },
    gaps,
  };
}
