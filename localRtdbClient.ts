/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  equalTo,
  get,
  onValue,
  orderByChild,
  push,
  query,
  ref,
  runTransaction,
  set,
  update,
  type Database,
  type DataSnapshot,
  type DatabaseReference,
  type Query,
  type QueryConstraint,
  type Unsubscribe,
} from 'firebase/database';
import { firebaseDb, isFirebaseConfigured } from '../lib/firebase';

export const LOCAL_DB_SENTINEL = { __pitchproLocalDb: true } as unknown as Database;

let inMemorySessionToken: string | null = null;

export function setLocalSessionToken(token: string | null): void {
  inMemorySessionToken = token;
  refreshAllLocalSubscriptions();
}

export function getLocalSessionToken(): string | null {
  return inMemorySessionToken;
}

export async function apiFetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('X-Requested-With', 'PitchPro-Client');
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }

  const res = await fetch(url, {
    ...init,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed.error === 'string' && parsed.error
        ? parsed.error
        : `Server request failed (${res.status}).`;
    const err = new Error(errMsg) as Error & { status?: number; data?: Record<string, unknown> };
    err.status = res.status;
    err.data = parsed;
    throw err;
  }

  return parsed as T;
}

interface LocalOrderConstraint {
  kind: 'orderByChild';
  field: string;
}

interface LocalEqualConstraint {
  kind: 'equalTo';
  value: string | number | boolean | null;
}

type LocalConstraint = LocalOrderConstraint | LocalEqualConstraint;

export interface LocalRefOrQuery {
  __localTarget: true;
  path: string;
  key: string | null;
  constraints: LocalConstraint[];
}

function isLocalTarget(target: unknown): target is LocalRefOrQuery {
  return Boolean(
    target &&
      typeof target === 'object' &&
      (target as LocalRefOrQuery).__localTarget === true
  );
}

function normalizePath(rawPath = ''): string {
  return rawPath.replace(/^\/+|\/+$/g, '');
}

function getLeafKey(cleanPath: string): string | null {
  if (!cleanPath) return null;
  const parts = cleanPath.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? null;
}

function generateLocalPushKey(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `_${Date.now().toString(36)}_${rand}`;
}

export function getActiveDbHandle(): Database | null {
  if (isFirebaseConfigured && firebaseDb) return firebaseDb;
  return LOCAL_DB_SENTINEL;
}

export function isLocalServerDbMode(): boolean {
  return !isFirebaseConfigured || !firebaseDb;
}

export function rtdbRef(db: Database, path = ''): DatabaseReference {
  if (isFirebaseConfigured && firebaseDb && db === firebaseDb) {
    return ref(db, path);
  }
  const clean = normalizePath(path);
  return {
    __localTarget: true,
    path: clean,
    key: getLeafKey(clean),
    constraints: [],
  } as unknown as DatabaseReference;
}

export function rtdbOrderByChild(field: string): QueryConstraint {
  if (isFirebaseConfigured && firebaseDb) {
    return orderByChild(field);
  }
  return { kind: 'orderByChild', field } as unknown as QueryConstraint;
}

export function rtdbEqualTo(value: string | number | boolean | null): QueryConstraint {
  if (isFirebaseConfigured && firebaseDb) {
    return equalTo(value);
  }
  return { kind: 'equalTo', value } as unknown as QueryConstraint;
}

export function rtdbQuery(target: Query | DatabaseReference, ...constraints: QueryConstraint[]): Query {
  if (isFirebaseConfigured && firebaseDb && !isLocalTarget(target)) {
    return query(target, ...constraints);
  }
  const local = target as unknown as LocalRefOrQuery;
  return {
    __localTarget: true,
    path: local.path,
    key: local.key,
    constraints: [...(local.constraints ?? []), ...(constraints as unknown as LocalConstraint[])],
  } as unknown as Query;
}

export function rtdbPush(target: DatabaseReference): DatabaseReference {
  if (isFirebaseConfigured && firebaseDb && !isLocalTarget(target)) {
    return push(target);
  }
  const local = target as unknown as LocalRefOrQuery;
  const key = generateLocalPushKey();
  const childPath = local.path ? `${local.path}/${key}` : key;
  return {
    __localTarget: true,
    path: childPath,
    key,
    constraints: [],
  } as unknown as DatabaseReference;
}

function buildLocalGetUrl(target: LocalRefOrQuery): string {
  const params = new URLSearchParams();
  params.set('path', target.path);
  for (const c of target.constraints) {
    if (c.kind === 'orderByChild') params.set('orderByChild', c.field);
    if (c.kind === 'equalTo' && c.value !== null) params.set('equalTo', String(c.value));
  }
  return `/api/rtdb/get?${params.toString()}`;
}

function makeSnapshot(val: unknown, key: string | null): DataSnapshot {
  return {
    val: () => val,
    exists: () => val !== null && val !== undefined,
    key,
  } as unknown as DataSnapshot;
}

export async function rtdbGet(target: Query | DatabaseReference): Promise<DataSnapshot> {
  if (isFirebaseConfigured && firebaseDb && !isLocalTarget(target)) {
    return get(target);
  }
  const local = target as unknown as LocalRefOrQuery;
  const res = await apiFetchJson<{ value: unknown; rev: number }>(buildLocalGetUrl(local));
  return makeSnapshot(res.value, local.key);
}

export async function rtdbSet(target: DatabaseReference, value: unknown): Promise<void> {
  if (isFirebaseConfigured && firebaseDb && !isLocalTarget(target)) {
    await set(target, value);
    return;
  }
  const local = target as unknown as LocalRefOrQuery;
  await apiFetchJson('/api/rtdb/set', {
    method: 'POST',
    body: JSON.stringify({ path: local.path, value }),
  });
}

export async function rtdbUpdate(
  target: DatabaseReference,
  updates: Record<string, unknown>
): Promise<void> {
  if (isFirebaseConfigured && firebaseDb && !isLocalTarget(target)) {
    await update(target, updates);
    return;
  }
  const local = target as unknown as LocalRefOrQuery;
  await apiFetchJson('/api/rtdb/update', {
    method: 'POST',
    body: JSON.stringify({ path: local.path, updates }),
  });
}

export async function rtdbRunTransaction<T>(
  target: DatabaseReference,
  transactionUpdate: (currentData: T | null) => T | null | undefined
): Promise<{ committed: boolean; snapshot: DataSnapshot }> {
  if (isFirebaseConfigured && firebaseDb && !isLocalTarget(target)) {
    return runTransaction(target, transactionUpdate as (cur: unknown) => unknown);
  }
  const local = target as unknown as LocalRefOrQuery;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const initial = await apiFetchJson<{ value: T | null; rev: number }>(buildLocalGetUrl(local));
    const nextVal = transactionUpdate(initial.value);
    if (nextVal === undefined) {
      return {
        committed: false,
        snapshot: makeSnapshot(initial.value, local.key),
      };
    }

    try {
      const committedRes = await apiFetchJson<{
        committed: boolean;
        value: T | null;
        rev: number;
      }>('/api/rtdb/transaction', {
        method: 'POST',
        body: JSON.stringify({
          path: local.path,
          expectedRev: initial.rev,
          nextValue: nextVal,
        }),
      });
      return {
        committed: committedRes.committed,
        snapshot: makeSnapshot(committedRes.value, local.key),
      };
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 409 && attempt < 5) {
        continue;
      }
      throw err;
    }
  }

  throw new Error('Concurrent transaction conflict. Please retry.');
}

// ---------- SSE Live Subscription Engine ----------
interface ActiveSubscription {
  id: number;
  target: LocalRefOrQuery;
  onNext: (snap: DataSnapshot) => void;
  onError?: (err: Error) => void;
}

let nextSubId = 1;
const activeSubs = new Map<number, ActiveSubscription>();
let sharedEventSource: EventSource | null = null;
let sseConnected = false;

function notifyConnectionSubscribers(connected: boolean): void {
  sseConnected = connected;
  for (const sub of activeSubs.values()) {
    if (sub.target.path === '.info/connected') {
      sub.onNext(makeSnapshot(connected, 'connected'));
    }
  }
}

function shouldRefreshSub(subPath: string, mutatedPaths: string[]): boolean {
  if (subPath === '.info/connected') return false;
  if (mutatedPaths.length === 0 || subPath === '') return true;
  return mutatedPaths.some(
    (m) => m === subPath || m.startsWith(`${subPath}/`) || subPath.startsWith(`${m}/`)
  );
}

async function fetchAndEmitSub(sub: ActiveSubscription): Promise<void> {
  if (sub.target.path === '.info/connected') {
    sub.onNext(makeSnapshot(sseConnected, 'connected'));
    return;
  }
  try {
    const res = await apiFetchJson<{ value: unknown; rev: number }>(buildLocalGetUrl(sub.target));
    if (activeSubs.has(sub.id)) {
      sub.onNext(makeSnapshot(res.value, sub.target.key));
    }
  } catch (err) {
    if (activeSubs.has(sub.id)) {
      sub.onError?.(err instanceof Error ? err : new Error('Failed to sync from server.'));
    }
  }
}

export function refreshAllLocalSubscriptions(mutatedPaths: string[] = []): void {
  for (const sub of activeSubs.values()) {
    if (shouldRefreshSub(sub.target.path, mutatedPaths)) {
      void fetchAndEmitSub(sub);
    }
  }
}

function ensureEventSource(): void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
  if (sharedEventSource) return;

  const es = new EventSource('/api/rtdb/stream', { withCredentials: true });
  sharedEventSource = es;

  es.onopen = () => {
    notifyConnectionSubscribers(true);
  };

  es.onmessage = (evt) => {
    try {
      const payload = JSON.parse(evt.data) as { type?: string; paths?: string[] };
      if (payload.type === 'connected') {
        notifyConnectionSubscribers(true);
      } else if (payload.type === 'mutation') {
        refreshAllLocalSubscriptions(Array.isArray(payload.paths) ? payload.paths : []);
      }
    } catch {
      // Ignore malformed SSE payloads
    }
  };

  es.onerror = () => {
    notifyConnectionSubscribers(false);
  };
}

export function rtdbOnValue(
  target: Query | DatabaseReference,
  onNext: (snapshot: DataSnapshot) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (isFirebaseConfigured && firebaseDb && !isLocalTarget(target)) {
    return onValue(target, onNext, onError);
  }

  const local = target as unknown as LocalRefOrQuery;
  const subId = nextSubId++;
  const sub: ActiveSubscription = {
    id: subId,
    target: local,
    onNext,
    onError,
  };
  activeSubs.set(subId, sub);
  ensureEventSource();
  void fetchAndEmitSub(sub);

  return () => {
    activeSubs.delete(subId);
    if (activeSubs.size === 0 && sharedEventSource) {
      sharedEventSource.close();
      sharedEventSource = null;
      sseConnected = false;
    }
  };
}
