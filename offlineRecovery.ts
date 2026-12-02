/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BallEvent } from '../types/pitchpro';

const DRAFT_PREFIX = 'pitchpro_offline_scoring_draft_v1_';
const FORM_DRAFT_PREFIX = 'pitchpro_form_draft_v1_';
const OPS_QUEUE_KEY = 'pitchpro_sync_ops_queue_v1';
export const SYNC_EVENT_NAME = 'pitchpro-sync-changed';

export interface OfflineScoringDraft {
  tournamentId: string;
  matchId: string;
  inningsId: string;
  queuedBalls: BallEvent[];
  updatedAt: number;
}

export interface LocalFormDraft<T = unknown> {
  key: string;
  data: T;
  baseUpdatedAt: number | null;
  savedAt: number;
  dirty: boolean;
}

export type SyncOperationStatus =
  | 'local_draft'
  | 'pending_sync'
  | 'server_confirmed'
  | 'conflict'
  | 'failed';

export interface PendingSyncOperation {
  operationId: string;
  entityType: 'tournament_config' | 'match_xi' | 'scoring_batch' | 'form_draft';
  entityKey: string;
  label: string;
  baseUpdatedAt: number | null;
  status: SyncOperationStatus;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
}

function notifySyncListeners(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SYNC_EVENT_NAME));
  }
}

export function createOperationId(prefix = 'op'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function hasVersionConflict(
  serverUpdatedAt: number | null | undefined,
  draftBaseUpdatedAt: number | null | undefined
): boolean {
  if (!serverUpdatedAt || !draftBaseUpdatedAt) return false;
  return serverUpdatedAt > draftBaseUpdatedAt;
}

export function loadOfflineScoringDraft(
  tournamentId: string,
  matchId: string
): OfflineScoringDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${tournamentId}_${matchId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineScoringDraft;
    if (!parsed || !Array.isArray(parsed.queuedBalls)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveOfflineScoringDraft(draft: OfflineScoringDraft): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      `${DRAFT_PREFIX}${draft.tournamentId}_${draft.matchId}`,
      JSON.stringify(draft)
    );
    notifySyncListeners();
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOfflineScoringDraft(tournamentId: string, matchId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${DRAFT_PREFIX}${tournamentId}_${matchId}`);
    notifySyncListeners();
  } catch {
    // Ignore
  }
}

export function countAllUnsyncedScoringBalls(): number {
  if (typeof window === 'undefined') return 0;
  let total = 0;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(DRAFT_PREFIX)) {
        const raw = window.localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as OfflineScoringDraft;
        if (Array.isArray(parsed?.queuedBalls)) {
          total += parsed.queuedBalls.length;
        }
      }
    }
  } catch {
    // Ignore
  }
  return total;
}

export function saveLocalFormDraft<T>(
  key: string,
  data: T,
  baseUpdatedAt: number | null = null,
  dirty = true
): LocalFormDraft<T> {
  const payload: LocalFormDraft<T> = {
    key,
    data,
    baseUpdatedAt,
    savedAt: Date.now(),
    dirty,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${FORM_DRAFT_PREFIX}${key}`, JSON.stringify(payload));
      notifySyncListeners();
    } catch {
      // Ignore storage quota errors
    }
  }
  return payload;
}

export function loadLocalFormDraft<T>(key: string): LocalFormDraft<T> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${FORM_DRAFT_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalFormDraft<T>;
    if (!parsed || typeof parsed.key !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearLocalFormDraft(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`${FORM_DRAFT_PREFIX}${key}`);
    notifySyncListeners();
  } catch {
    // Ignore
  }
}

export function listPendingOperations(): PendingSyncOperation[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OPS_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PendingSyncOperation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function upsertPendingOperation(op: PendingSyncOperation): PendingSyncOperation[] {
  const existing = listPendingOperations();
  const idx = existing.findIndex(
    (item) => item.operationId === op.operationId || item.entityKey === op.entityKey
  );
  const next = [...existing];
  if (idx >= 0) {
    next[idx] = op;
  } else {
    next.push(op);
  }
  // Keep queue bounded cleanly for local storage hygiene
  const bounded = next.slice(-50);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(OPS_QUEUE_KEY, JSON.stringify(bounded));
      notifySyncListeners();
    } catch {
      // Ignore
    }
  }
  return bounded;
}

export function removePendingOperation(entityKeyOrOpId: string): void {
  const next = listPendingOperations().filter(
    (item) => item.operationId !== entityKeyOrOpId && item.entityKey !== entityKeyOrOpId
  );
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(OPS_QUEUE_KEY, JSON.stringify(next));
      notifySyncListeners();
    } catch {
      // Ignore
    }
  }
}

export function countPendingSyncItems(): number {
  const ops = listPendingOperations().filter(
    (o) => o.status === 'local_draft' || o.status === 'pending_sync' || o.status === 'failed' || o.status === 'conflict'
  );
  return ops.length + countAllUnsyncedScoringBalls();
}
