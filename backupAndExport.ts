/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  AuctionSession,
  Franchise,
  Match,
  Player,
  PlayerTournamentStats,
  PointsTableRow,
  PurchaseRecord,
  RetentionRecord,
  SquadEntry,
  Tournament,
} from '../types/pitchpro';

export interface TournamentBackupPayload {
  schemaVersion: '2.0.0';
  exportedAt: string;
  tournamentId: string;
  tournament: Tournament;
  franchises: Record<string, Franchise> | null;
  players: Record<string, Player> | null;
  auction: AuctionSession | null;
  purchases: Record<string, PurchaseRecord> | null;
  retentions: Record<string, RetentionRecord> | null;
  squads: Record<string, Record<string, SquadEntry>> | null;
  matches: Record<string, Match> | null;
  pointsTable: Record<string, PointsTableRow> | null;
  playerStats: Record<string, PlayerTournamentStats> | null;
}

export interface BackupValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  counts: {
    franchises: number;
    players: number;
    matches: number;
    purchases: number;
  };
  payload: TournamentBackupPayload | null;
}

export function validateBackupPayload(raw: unknown): BackupValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!raw || typeof raw !== 'object') {
    return {
      valid: false,
      errors: ['Backup file must contain a JSON object.'],
      warnings: [],
      counts: { franchises: 0, players: 0, matches: 0, purchases: 0 },
      payload: null,
    };
  }

  const candidate = raw as Partial<TournamentBackupPayload> & {
    tournament?: Partial<Tournament> | null;
  };

  if (!candidate.schemaVersion || (candidate.schemaVersion !== '2.0.0' && candidate.schemaVersion !== ('1.0.0' as string))) {
    errors.push(`Unsupported or missing backup schemaVersion ("${String(candidate.schemaVersion ?? '')}").`);
  }

  if (!candidate.tournament || !candidate.tournament.id || !candidate.tournament.name) {
    errors.push('Backup payload is missing valid tournament metadata (id and name).');
  }

  // Ensure private player contacts are never accidentally bundled in public backups
  if ('playerContacts' in candidate && candidate.playerContacts) {
    warnings.push('Ignored unexpected playerContacts block to preserve privacy boundary.');
  }

  const franchises = (candidate.franchises ?? {}) as Record<string, Franchise>;
  const players = (candidate.players ?? {}) as Record<string, Player>;
  const matches = (candidate.matches ?? {}) as Record<string, Match>;
  const purchases = (candidate.purchases ?? {}) as Record<string, PurchaseRecord>;

  for (const [fId, f] of Object.entries(franchises)) {
    if (!f || !f.name || !f.shortCode) {
      errors.push(`Invalid franchise entry at key "${fId}".`);
    }
    if (f && 'memberUids' in f && f.memberUids) {
      warnings.push(`Legacy memberUids stripped from franchise "${f.shortCode}" on restore.`);
    }
  }

  for (const [pId, p] of Object.entries(players)) {
    if (!p || !p.fullName || !p.role) {
      errors.push(`Invalid player entry at key "${pId}".`);
    }
    if (p && ('email' in p || 'phone' in p || 'residentialAddress' in p || 'dateOfBirth' in p)) {
      errors.push(`Security validation failed: private PII fields found in public player "${pId}".`);
    }
  }

  for (const [mId, m] of Object.entries(matches)) {
    if (!m || !m.homeFranchiseId || !m.awayFranchiseId) {
      errors.push(`Invalid match entry at key "${mId}".`);
    }
  }

  const normalizedPayload: TournamentBackupPayload | null =
    errors.length === 0 && candidate.tournament
      ? {
          schemaVersion: '2.0.0',
          exportedAt: candidate.exportedAt ?? new Date().toISOString(),
          tournamentId: candidate.tournamentId ?? candidate.tournament.id!,
          tournament: candidate.tournament as Tournament,
          franchises: candidate.franchises ?? null,
          players: candidate.players ?? null,
          auction: candidate.auction ?? null,
          purchases: candidate.purchases ?? null,
          retentions: candidate.retentions ?? null,
          squads: candidate.squads ?? null,
          matches: candidate.matches ?? null,
          pointsTable: candidate.pointsTable ?? null,
          playerStats: candidate.playerStats ?? null,
        }
      : null;

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    counts: {
      franchises: Object.keys(franchises).length,
      players: Object.keys(players).length,
      matches: Object.keys(matches).length,
      purchases: Object.keys(purchases).length,
    },
    payload: normalizedPayload,
  };
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return lines.join('\r\n');
}

export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
