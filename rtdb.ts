/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  sendPasswordResetEmail,
  signOut as secondarySignOut,
  updateProfile,
} from 'firebase/auth';
import type { Database, Unsubscribe } from 'firebase/database';
import {
  apiFetchJson,
  getActiveDbHandle,
  isLocalServerDbMode,
  rtdbEqualTo as equalTo,
  rtdbGet as get,
  rtdbOnValue as onValue,
  rtdbOrderByChild as orderByChild,
  rtdbPush as push,
  rtdbQuery as query,
  rtdbRef as ref,
  rtdbRunTransaction as runTransaction,
  rtdbSet as set,
  rtdbUpdate as update,
} from './localRtdbClient';
import {
  generateRandomDraftOrder,
  validateBidPlacement,
  validateDraftPick,
  validateSaleCompletion,
} from '../domain/auctionEngine';
import {
  validateBackupPayload,
  type BackupValidationReport,
  type TournamentBackupPayload,
} from '../domain/backupAndExport';
import {
  computeInningsStateFromBalls,
  computePointsTableAndNRR,
  computeTournamentPlayerStats,
  createBallEventDraft,
  evaluateRegulationMatchResult,
  evaluateSuperOverOutcome,
  evaluateTestMatchOutcome,
} from '../domain/cricketEngine';
import {
  STANDALONE_TOURNAMENT_ID,
  getMatchPlayingTeamSize,
  migrateTournamentRecord,
  normalizeTournamentConfig,
  type FixtureDraft,
} from '../domain/tournamentConfig';
import { firebaseConfig } from '../lib/firebase';
import type {
  AccessRequest,
  AuctionRound,
  AuctionSession,
  AuditLogEntry,
  BackupMeta,
  BallEvent,
  BidRecord,
  DismissalType,
  DraftOrderRound,
  DraftSelection,
  ExtraType,
  Franchise,
  FranchiseMember,
  IndependentTeam,
  IndependentTeamPlayer,
  Innings,
  Match,
  Player,
  PlayerPrivateContact,
  PlayerRegistrationStatus,
  PlayerTournamentStats,
  PointsTableRow,
  PurchaseRecord,
  RainRevision,
  RetentionRecord,
  Scorecard,
  ScorerTier,
  Season,
  SquadEntry,
  SuperOverRecord,
  Tournament,
  TournamentAnnouncement,
  TournamentArchiveRecord,
  TournamentOfficial,
  UserProfile,
  UserRole,
} from '../types/pitchpro';

function requireDb(forWrite = true): Database {
  const db = getActiveDbHandle();
  if (!db) {
    throw new Error(
      'Database connection is unavailable. Configure Firebase or ensure the PitchPro server is running.'
    );
  }
  if (forWrite && typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(
      'You are currently offline. Changes cannot be saved or synced until your connection is restored.'
    );
  }
  return db;
}

function recordMapToArray<T>(val: Record<string, T> | null | undefined): T[] {
  if (!val || typeof val !== 'object') return [];
  return Object.values(val);
}

export function subscribeCollection<T>(
  path: string,
  onData: (items: T[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const db = getActiveDbHandle();
  if (!db) {
    onData([]);
    return () => {};
  }
  const nodeRef = ref(db, path);
  return onValue(
    nodeRef,
    (snapshot) => {
      const val = snapshot.val() as Record<string, T> | null;
      onData(recordMapToArray(val));
    },
    (error) => {
      onError?.(error);
    }
  );
}

export function subscribePublishedTournaments(
  isAuthenticatedOfficial: boolean,
  onData: (items: Tournament[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const db = getActiveDbHandle();
  if (!db) {
    onData([]);
    return () => {};
  }
  const targetRef = isAuthenticatedOfficial
    ? ref(db, 'tournaments')
    : query(ref(db, 'tournaments'), orderByChild('isPublished'), equalTo(true));

  return onValue(
    targetRef,
    (snapshot) => {
      const val = snapshot.val() as Record<string, Tournament> | null;
      const list = recordMapToArray(val).map(migrateTournamentRecord);
      onData(list);
    },
    (error) => {
      onError?.(error);
    }
  );
}

export function subscribeValue<T>(
  path: string,
  onData: (value: T | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const db = getActiveDbHandle();
  if (!db) {
    onData(null);
    return () => {};
  }
  const nodeRef = ref(db, path);
  return onValue(
    nodeRef,
    (snapshot) => {
      onData((snapshot.val() as T | null) ?? null);
    },
    (error) => {
      onError?.(error);
    }
  );
}

export function subscribeConnectionState(
  onConnected: (connected: boolean) => void
): Unsubscribe {
  const db = getActiveDbHandle();
  if (!db) {
    onConnected(false);
    return () => {};
  }
  const connRef = ref(db, '.info/connected');
  return onValue(
    connRef,
    (snapshot) => {
      onConnected(Boolean(snapshot.val()));
    },
    () => {
      onConnected(false);
    }
  );
}

// ---------- Atomic Audit Helpers ----------
function addAtomicAuditLog(
  db: Database,
  updates: Record<string, unknown>,
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'>
): void {
  const logRef = push(ref(db, 'auditLogs'));
  const id = logRef.key;
  if (!id) return;
  const full: AuditLogEntry = {
    ...entry,
    id,
    timestamp: Date.now(),
  };
  updates[`auditLogs/${id}`] = full;
}

export async function appendAuditLog(
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'>
): Promise<void> {
  const db = requireDb();
  const logRef = push(ref(db, 'auditLogs'));
  const id = logRef.key;
  if (!id) return;
  const full: AuditLogEntry = {
    ...entry,
    id,
    timestamp: Date.now(),
  };
  await set(logRef, full);
}

// ---------- Seasons ----------
export async function createSeason(
  input: Omit<Season, 'id' | 'createdAt'>,
  actor: UserProfile
): Promise<Season> {
  const db = requireDb();
  const seasonRef = push(ref(db, 'seasons'));
  const id = seasonRef.key!;
  const season: Season = {
    ...input,
    id,
    createdAt: Date.now(),
  };
  const updates: Record<string, unknown> = {
    [`seasons/${id}`]: season,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'CREATE_SEASON',
    entityType: 'season',
    entityId: id,
    summary: `Created season ${season.name} (${season.year})`,
  });
  await update(ref(db), updates);
  return season;
}

export async function updateSeason(
  seasonId: string,
  patch: Partial<Season>,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    updates[`seasons/${seasonId}/${k}`] = v;
  }
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'UPDATE_SEASON',
    entityType: 'season',
    entityId: seasonId,
    summary: `Updated season ${patch.name ?? seasonId}`,
  });
  await update(ref(db), updates);
}

// ---------- Tournaments & Announcements ----------
export async function createTournament(
  input: Omit<Tournament, 'id' | 'createdBy' | 'createdAt' | 'updatedAt' | 'isPublished'>,
  actor: UserProfile
): Promise<Tournament> {
  const db = requireDb();
  const tRef = push(ref(db, 'tournaments'));
  const id = tRef.key!;
  const now = Date.now();
  const tournament: Tournament = {
    ...input,
    config: normalizeTournamentConfig(input.config),
    isPublished: input.status !== 'draft',
    id,
    createdBy: actor.uid,
    createdAt: now,
    updatedAt: now,
  };
  const updates: Record<string, unknown> = {
    [`tournaments/${id}`]: tournament,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'CREATE_TOURNAMENT',
    entityType: 'tournament',
    entityId: id,
    summary: `Created tournament ${tournament.name} (${tournament.format})`,
  });
  await update(ref(db), updates);
  return tournament;
}

export async function updateTournament(
  tournamentId: string,
  patch: Partial<Tournament>,
  actor: UserProfile,
  options?: { expectedUpdatedAt?: number | null }
): Promise<void> {
  const db = requireDb();
  if (typeof options?.expectedUpdatedAt === 'number') {
    const serverUpdatedSnap = await get(ref(db, `tournaments/${tournamentId}/updatedAt`));
    const serverTs = serverUpdatedSnap.val() as number | null;
    if (typeof serverTs === 'number' && serverTs > options.expectedUpdatedAt) {
      throw new Error(
        'Server has a newer tournament configuration update. Reload server changes before overwriting.'
      );
    }
  }
  const updates: Record<string, unknown> = {
    [`tournaments/${tournamentId}/updatedAt`]: Date.now(),
  };
  for (const [k, v] of Object.entries(patch)) {
    updates[`tournaments/${tournamentId}/${k}`] =
      k === 'config' && v ? normalizeTournamentConfig(v as Tournament['config']) : v;
  }
  if (patch.status !== undefined) {
    updates[`tournaments/${tournamentId}/isPublished`] = patch.status !== 'draft';
  }
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'UPDATE_TOURNAMENT',
    entityType: 'tournament',
    entityId: tournamentId,
    summary: `Updated tournament configuration (${patch.status ?? 'settings'})`,
  });
  await update(ref(db), updates);
}

export async function createAnnouncement(
  tournamentId: string,
  input: { title: string; message: string; priority: 'info' | 'important' },
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const aRef = push(ref(db, `announcements/${tournamentId}`));
  const id = aRef.key!;
  const item: TournamentAnnouncement = {
    id,
    tournamentId,
    title: input.title.trim(),
    message: input.message.trim(),
    priority: input.priority,
    createdByUid: actor.uid,
    createdAt: Date.now(),
  };
  const updates: Record<string, unknown> = {
    [`announcements/${tournamentId}/${id}`]: item,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'CREATE_ANNOUNCEMENT',
    entityType: 'announcement',
    entityId: id,
    summary: `Published announcement: ${item.title}`,
  });
  await update(ref(db), updates);
}

export async function deleteAnnouncement(
  tournamentId: string,
  announcementId: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`announcements/${tournamentId}/${announcementId}`]: null,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DELETE_ANNOUNCEMENT',
    entityType: 'announcement',
    entityId: announcementId,
    summary: `Removed announcement ${announcementId}`,
  });
  await update(ref(db), updates);
}

// ---------- Franchises & Isolated Membership ----------
export async function createFranchise(
  input: Omit<Franchise, 'id' | 'createdAt' | 'updatedAt' | 'memberUids'>,
  actor: UserProfile
): Promise<Franchise> {
  const db = requireDb();
  const fRef = push(ref(db, `franchises/${input.tournamentId}`));
  const id = fRef.key!;
  const now = Date.now();
  const franchise: Franchise = {
    ...input,
    id,
    retainedCount: input.retainedCount ?? 0,
    createdAt: now,
    updatedAt: now,
  };
  const updates: Record<string, unknown> = {
    [`franchises/${input.tournamentId}/${id}`]: franchise,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'CREATE_FRANCHISE',
    entityType: 'franchise',
    entityId: id,
    summary: `Registered franchise ${franchise.name} (${franchise.shortCode})`,
  });
  await update(ref(db), updates);
  return franchise;
}

export async function updateFranchise(
  tournamentId: string,
  franchiseId: string,
  patch: Partial<Franchise>,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`franchises/${tournamentId}/${franchiseId}/updatedAt`]: Date.now(),
  };
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'memberUids') continue;
    updates[`franchises/${tournamentId}/${franchiseId}/${k}`] = v;
  }
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'UPDATE_FRANCHISE',
    entityType: 'franchise',
    entityId: franchiseId,
    summary: `Updated franchise ${patch.name ?? franchiseId}`,
  });
  await update(ref(db), updates);
}

export async function assignUserToFranchise(
  targetUser: UserProfile,
  tournamentId: string,
  franchiseId: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const cleanFranchiseId = franchiseId.trim();
  const now = Date.now();
  const updates: Record<string, unknown> = {};

  if (targetUser.franchiseId && targetUser.franchiseId !== cleanFranchiseId) {
    updates[`franchiseMembers/${tournamentId}/${targetUser.franchiseId}/${targetUser.uid}`] = null;
  }

  updates[`users/${targetUser.uid}/franchiseId`] = cleanFranchiseId || null;
  updates[`users/${targetUser.uid}/updatedAt`] = now;

  if (cleanFranchiseId) {
    const memberRecord: FranchiseMember = {
      uid: targetUser.uid,
      email: targetUser.email,
      displayName: targetUser.displayName,
      assignedAt: now,
      assignedBy: actor.uid,
    };
    updates[`franchiseMembers/${tournamentId}/${cleanFranchiseId}/${targetUser.uid}`] =
      memberRecord;
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: cleanFranchiseId ? 'ASSIGN_FRANCHISE_MEMBER' : 'UNASSIGN_FRANCHISE_MEMBER',
    entityType: 'franchise_member',
    entityId: cleanFranchiseId || targetUser.uid,
    summary: cleanFranchiseId
      ? `Assigned ${targetUser.email} to franchise ${cleanFranchiseId}`
      : `Unassigned ${targetUser.email} from franchise`,
  });

  await update(ref(db), updates);
}

export async function removeFranchise(
  tournamentId: string,
  franchiseId: string,
  franchiseName: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const membersSnap = await get(ref(db, `franchiseMembers/${tournamentId}/${franchiseId}`));
  const membersData = membersSnap.val() as Record<string, FranchiseMember> | null;
  const now = Date.now();

  const updates: Record<string, unknown> = {
    [`franchises/${tournamentId}/${franchiseId}`]: null,
    [`franchiseMembers/${tournamentId}/${franchiseId}`]: null,
  };

  if (membersData) {
    for (const memberUid of Object.keys(membersData)) {
      updates[`users/${memberUid}/franchiseId`] = null;
      updates[`users/${memberUid}/updatedAt`] = now;
    }
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DELETE_FRANCHISE',
    entityType: 'franchise',
    entityId: franchiseId,
    summary: `Removed franchise ${franchiseName}`,
  });

  await update(ref(db), updates);
}

// ---------- Officials & Account Management ----------
export async function assignOfficialToTournament(
  targetUser: UserProfile,
  tournamentId: string,
  assign: boolean,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const updates: Record<string, unknown> = {
    [`users/${targetUser.uid}/assignedTournamentIds/${tournamentId}`]: assign ? true : null,
    [`users/${targetUser.uid}/updatedAt`]: now,
  };

  if (assign && (targetUser.role === 'auctioneer' || targetUser.role === 'scorer')) {
    const official: TournamentOfficial = {
      uid: targetUser.uid,
      email: targetUser.email,
      displayName: targetUser.displayName,
      role: targetUser.role,
      scorerTier: targetUser.scorerTier ?? null,
      assignedAt: now,
      assignedBy: actor.uid,
    };
    updates[`tournamentOfficials/${tournamentId}/${targetUser.uid}`] = official;
  } else {
    updates[`tournamentOfficials/${tournamentId}/${targetUser.uid}`] = null;
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: assign ? 'ASSIGN_TOURNAMENT_OFFICIAL' : 'REMOVE_TOURNAMENT_OFFICIAL',
    entityType: 'user_role',
    entityId: `${tournamentId}:${targetUser.uid}`,
    summary: `${assign ? 'Assigned' : 'Unassigned'} ${targetUser.email} (${targetUser.role}) for tournament ${tournamentId}`,
  });

  await update(ref(db), updates);
}

/**
 * Admin-managed account creation/invitation on Firebase Spark without signing out the active Admin.
 * Uses an isolated temporary secondary Firebase app to create the Auth user and immediately dispatch
 * a password-reset email so the user sets their own private password.
 */
export async function adminCreateAndInviteAccount(
  input: {
    email: string;
    displayName: string;
    role: Exclude<UserRole, 'admin'>;
    scorerTier?: ScorerTier | null;
    franchiseId?: string | null;
    tournamentId?: string | null;
  },
  adminActor: UserProfile
): Promise<UserProfile & { oneTimeSetupPath?: string }> {
  const db = requireDb();
  const cleanEmail = input.email.trim();
  const cleanName = input.displayName.trim();
  if (!cleanEmail || !cleanName) {
    throw new Error('Display name and email address are required.');
  }

  if (isLocalServerDbMode()) {
    const res = await apiFetchJson<{ profile: UserProfile; setupToken: string }>(
      '/api/auth/admin-create-user',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    );
    const setupPath = `/login?setupToken=${encodeURIComponent(res.setupToken)}&email=${encodeURIComponent(cleanEmail)}`;
    return { ...res.profile, oneTimeSetupPath: setupPath };
  }

  // Generate an ephemeral one-time credential used solely to create the Auth record,
  // then immediately email the user a reset link so they set their own password.
  const randomBytes = new Uint8Array(18);
  crypto.getRandomValues(randomBytes);
  const ephemeralPassword = Array.from(randomBytes, (b) => b.toString(36).padStart(2, '0')).join('');

  const secondaryApp = initializeApp(firebaseConfig, `pitchpro-invite-${Date.now()}`);
  try {
    const secondaryAuth = getAuth(secondaryApp);
    const cred = await createUserWithEmailAndPassword(secondaryAuth, cleanEmail, ephemeralPassword);
    await updateProfile(cred.user, { displayName: cleanName });
    await sendPasswordResetEmail(secondaryAuth, cleanEmail);
    await secondarySignOut(secondaryAuth);

    const now = Date.now();
    const newProfile: UserProfile = {
      uid: cred.user.uid,
      email: cleanEmail,
      displayName: cleanName,
      role: input.role,
      status: 'active',
      franchiseId: input.role === 'franchise_owner' ? (input.franchiseId ?? null) : null,
      scorerTier: input.role === 'scorer' ? (input.scorerTier ?? 'scorer') : null,
      assignedTournamentIds:
        input.tournamentId && (input.role === 'auctioneer' || input.role === 'scorer')
          ? { [input.tournamentId]: true }
          : undefined,
      preferredLanguage: 'en',
      invitedBy: adminActor.uid,
      createdAt: now,
      updatedAt: now,
    };

    const updates: Record<string, unknown> = {
      [`users/${cred.user.uid}`]: newProfile,
    };

    if (input.tournamentId && input.role === 'franchise_owner' && input.franchiseId) {
      updates[`franchiseMembers/${input.tournamentId}/${input.franchiseId}/${cred.user.uid}`] = {
        uid: cred.user.uid,
        email: cleanEmail,
        displayName: cleanName,
        assignedAt: now,
        assignedBy: adminActor.uid,
      } satisfies FranchiseMember;
    }
    if (input.tournamentId && (input.role === 'auctioneer' || input.role === 'scorer')) {
      updates[`tournamentOfficials/${input.tournamentId}/${cred.user.uid}`] = {
        uid: cred.user.uid,
        email: cleanEmail,
        displayName: cleanName,
        role: input.role,
        scorerTier: input.role === 'scorer' ? (input.scorerTier ?? 'scorer') : null,
        assignedAt: now,
        assignedBy: adminActor.uid,
      } satisfies TournamentOfficial;
    }

    addAtomicAuditLog(db, updates, {
      actorUid: adminActor.uid,
      actorEmail: adminActor.email,
      actorRole: adminActor.role,
      action: 'ADMIN_INVITE_ACCOUNT',
      entityType: 'user_role',
      entityId: cred.user.uid,
      summary: `Created & sent password setup email to ${cleanEmail} as ${input.role}`,
    });

    await update(ref(db), updates);
    return newProfile;
  } finally {
    await deleteApp(secondaryApp);
  }
}

export async function submitAccessRequest(
  user: UserProfile,
  payload: {
    requestedRole: Exclude<UserRole, 'admin' | 'public_viewer'>;
    requestedTournamentId?: string | null;
    requestedFranchiseId?: string | null;
    requestedFranchiseName?: string | null;
    requestedScorerTier?: ScorerTier | null;
    notes?: string;
  }
): Promise<AccessRequest> {
  const db = requireDb();
  const reqRef = push(ref(db, 'accessRequests'));
  const id = reqRef.key!;
  const request: AccessRequest = {
    id,
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    requestedRole: payload.requestedRole,
    requestedTournamentId: payload.requestedTournamentId ?? null,
    requestedFranchiseId: payload.requestedFranchiseId ?? null,
    requestedFranchiseName: payload.requestedFranchiseName ?? null,
    requestedScorerTier: payload.requestedScorerTier ?? null,
    notes: payload.notes ?? '',
    status: 'pending',
    createdAt: Date.now(),
  };
  await set(reqRef, request);
  return request;
}

export async function reviewAccessRequest(
  request: AccessRequest,
  decision: 'approved' | 'rejected',
  adminActor: UserProfile,
  options?: {
    assignFranchiseId?: string | null;
    tournamentId?: string | null;
    assignScorerTier?: ScorerTier | null;
  }
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const tournamentId = options?.tournamentId ?? request.requestedTournamentId ?? null;
  const updates: Record<string, unknown> = {
    [`accessRequests/${request.id}/status`]: decision,
    [`accessRequests/${request.id}/reviewedBy`]: adminActor.uid,
    [`accessRequests/${request.id}/reviewedAt`]: now,
  };

  if (decision === 'approved') {
    updates[`users/${request.uid}/role`] = request.requestedRole;
    updates[`users/${request.uid}/status`] = 'active';
    updates[`users/${request.uid}/updatedAt`] = now;

    if (request.requestedRole === 'franchise_owner') {
      const fId = options?.assignFranchiseId ?? request.requestedFranchiseId ?? null;
      updates[`users/${request.uid}/franchiseId`] = fId;
      if (fId && tournamentId) {
        updates[`franchiseMembers/${tournamentId}/${fId}/${request.uid}`] = {
          uid: request.uid,
          email: request.email,
          displayName: request.displayName,
          assignedAt: now,
          assignedBy: adminActor.uid,
        } satisfies FranchiseMember;
      }
    } else if (request.requestedRole === 'scorer' || request.requestedRole === 'auctioneer') {
      const tier =
        request.requestedRole === 'scorer'
          ? (options?.assignScorerTier ?? request.requestedScorerTier ?? 'scorer')
          : null;
      if (request.requestedRole === 'scorer') {
        updates[`users/${request.uid}/scorerTier`] = tier;
      }
      if (tournamentId) {
        updates[`users/${request.uid}/assignedTournamentIds/${tournamentId}`] = true;
        updates[`tournamentOfficials/${tournamentId}/${request.uid}`] = {
          uid: request.uid,
          email: request.email,
          displayName: request.displayName,
          role: request.requestedRole,
          scorerTier: tier,
          assignedAt: now,
          assignedBy: adminActor.uid,
        } satisfies TournamentOfficial;
      }
    }
  }

  addAtomicAuditLog(db, updates, {
    actorUid: adminActor.uid,
    actorEmail: adminActor.email,
    actorRole: adminActor.role,
    action: decision === 'approved' ? 'APPROVE_ACCESS_REQUEST' : 'REJECT_ACCESS_REQUEST',
    entityType: 'access_request',
    entityId: request.id,
    summary: `${decision === 'approved' ? 'Approved' : 'Rejected'} ${request.email} for ${request.requestedRole}`,
  });

  await update(ref(db), updates);
}

export async function updateUserRoleAndTier(
  targetUid: string,
  patch: {
    role?: UserRole;
    status?: UserProfile['status'];
    scorerTier?: ScorerTier | null;
    franchiseId?: string | null;
  },
  adminActor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`users/${targetUid}/updatedAt`]: Date.now(),
  };
  for (const [k, v] of Object.entries(patch)) {
    updates[`users/${targetUid}/${k}`] = v;
  }
  addAtomicAuditLog(db, updates, {
    actorUid: adminActor.uid,
    actorEmail: adminActor.email,
    actorRole: adminActor.role,
    action: 'UPDATE_USER_ROLE',
    entityType: 'user_role',
    entityId: targetUid,
    summary: `Updated user ${targetUid} permissions (${JSON.stringify(patch)})`,
  });
  await update(ref(db), updates);
}

// ---------- Players & Admin-Only Contacts ----------
export async function registerPlayer(
  publicInput: Omit<Player, 'id' | 'createdAt' | 'updatedAt'>,
  contactInput: Omit<PlayerPrivateContact, 'playerId' | 'tournamentId' | 'updatedAt'>,
  actor: UserProfile
): Promise<Player> {
  const db = requireDb();
  const pRef = push(ref(db, `players/${publicInput.tournamentId}`));
  const id = pRef.key!;
  const now = Date.now();

  const player: Player = {
    ...publicInput,
    playerCode:
      publicInput.playerCode?.trim() ||
      `PP${new Date().getFullYear().toString().slice(-2)}-${id.slice(-4).toUpperCase()}`,
    registrationStatus: publicInput.registrationStatus ?? 'approved',
    auctionRound: publicInput.auctionRound ?? 1,
    id,
    createdAt: now,
    updatedAt: now,
  };

  const privateContact: PlayerPrivateContact = {
    ...contactInput,
    playerId: id,
    tournamentId: publicInput.tournamentId,
    updatedAt: now,
  };

  const updates: Record<string, unknown> = {
    [`players/${publicInput.tournamentId}/${id}`]: player,
    [`playerContacts/${publicInput.tournamentId}/${id}`]: privateContact,
  };

  if (publicInput.soldToFranchiseId) {
    updates[`squads/${publicInput.tournamentId}/${publicInput.soldToFranchiseId}/${id}`] = {
      playerId: id,
      franchiseId: publicInput.soldToFranchiseId,
      tournamentId: publicInput.tournamentId,
      acquiredPrice: publicInput.soldPrice ?? publicInput.basePrice ?? 0,
      acquisitionType: 'direct',
      acquiredAt: now,
    } satisfies SquadEntry;
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'REGISTER_PLAYER',
    entityType: 'player',
    entityId: id,
    summary: `Registered player ${player.fullName} (${player.playerCode}, ${player.role})`,
  });
  await update(ref(db), updates);
  return player;
}

export async function approvePlayerRegistration(
  tournamentId: string,
  playerId: string,
  playerName: string,
  status: PlayerRegistrationStatus,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`players/${tournamentId}/${playerId}/registrationStatus`]: status,
    [`players/${tournamentId}/${playerId}/updatedAt`]: Date.now(),
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'REVIEW_PLAYER_REGISTRATION',
    entityType: 'player',
    entityId: playerId,
    summary: `Marked player ${playerName} registration as ${status}`,
  });
  await update(ref(db), updates);
}

export async function bulkImportPlayers(
  tournamentId: string,
  rows: Array<{
    publicData: Omit<Player, 'id' | 'tournamentId' | 'createdAt' | 'updatedAt'>;
    contactData?: Partial<Omit<PlayerPrivateContact, 'playerId' | 'tournamentId' | 'updatedAt'>>;
  }>,
  actor: UserProfile
): Promise<number> {
  const db = requireDb();
  const now = Date.now();
  const updates: Record<string, unknown> = {};
  let count = 0;

  for (const row of rows) {
    const pRef = push(ref(db, `players/${tournamentId}`));
    const id = pRef.key;
    if (!id) continue;
    updates[`players/${tournamentId}/${id}`] = {
      ...row.publicData,
      playerCode:
        row.publicData.playerCode?.trim() ||
        `PP${new Date().getFullYear().toString().slice(-2)}-${id.slice(-4).toUpperCase()}`,
      registrationStatus: row.publicData.registrationStatus ?? 'pending',
      id,
      tournamentId,
      importedFromPdf: true,
      createdAt: now,
      updatedAt: now,
    } satisfies Player;

    updates[`playerContacts/${tournamentId}/${id}`] = {
      playerId: id,
      tournamentId,
      age: row.contactData?.age ?? null,
      dateOfBirth: row.contactData?.dateOfBirth ?? '',
      village: row.contactData?.village ?? '',
      residentialAddress: row.contactData?.residentialAddress ?? '',
      phone: row.contactData?.phone ?? '',
      email: row.contactData?.email ?? '',
      emergencyContactName: row.contactData?.emergencyContactName ?? '',
      emergencyContactPhone: row.contactData?.emergencyContactPhone ?? '',
      updatedAt: now,
    } satisfies PlayerPrivateContact;
    count += 1;
  }

  if (count > 0) {
    addAtomicAuditLog(db, updates, {
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'BULK_IMPORT_PLAYERS',
      entityType: 'player',
      entityId: tournamentId,
      summary: `Imported ${count} players into tournament roster`,
    });
    await update(ref(db), updates);
  }
  return count;
}

export async function deletePlayer(
  tournamentId: string,
  playerId: string,
  playerName: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`players/${tournamentId}/${playerId}`]: null,
    [`playerContacts/${tournamentId}/${playerId}`]: null,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DELETE_PLAYER',
    entityType: 'player',
    entityId: playerId,
    summary: `Removed player ${playerName}`,
  });
  await update(ref(db), updates);
}

// ---------- Open Auction, Rounds & Retention ----------
export async function updateAuctionControlState(
  tournament: Tournament,
  patch: Partial<AuctionSession>,
  actor: UserProfile,
  auditSummary: string
): Promise<void> {
  const db = requireDb();
  const config = normalizeTournamentConfig(tournament.config);
  const auctionRef = ref(db, `auctions/${tournament.id}`);
  const snap = await get(auctionRef);
  const existing = (snap.val() as AuctionSession | null) ?? {
    id: tournament.id,
    tournamentId: tournament.id,
    status: 'idle',
    mode: config.auctionMode,
    roundNumber: 1,
    currentPlayerId: null,
    currentBidAmount: 0,
    highestBidderFranchiseId: null,
    highestBidderUserUid: null,
    countdownEndsAt: null,
    countdownDurationSeconds: config.bidCountdownSeconds,
    lotNumber: 0,
    updatedBy: actor.uid,
    updatedAt: Date.now(),
  };

  const next: AuctionSession = {
    ...existing,
    ...patch,
    updatedBy: actor.uid,
    updatedAt: Date.now(),
    lastActionSummary: auditSummary,
  };

  const updates: Record<string, unknown> = {
    [`auctions/${tournament.id}`]: next,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'AUCTION_CONTROL',
    entityType: 'auction',
    entityId: tournament.id,
    summary: auditSummary,
  });
  await update(ref(db), updates);
}

export async function selectPlayerForAuctionBlock(
  tournament: Tournament,
  player: Player,
  customBasePrice: number | null,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const config = normalizeTournamentConfig(tournament.config);
  const snap = await get(ref(db, `auctions/${tournament.id}`));
  const existing = snap.val() as AuctionSession | null;

  if (existing?.currentPlayerId && existing.currentPlayerId !== player.id) {
    const prevSnap = await get(ref(db, `players/${tournament.id}/${existing.currentPlayerId}`));
    const prevPlayer = prevSnap.val() as Player | null;
    if (prevPlayer && prevPlayer.auctionStatus === 'on_block') {
      throw new Error('Close the active player lot (Sold/Unsold/Withdrawn) before selecting the next player.');
    }
  }

  const basePrice =
    customBasePrice && customBasePrice > 0 ? customBasePrice : player.basePrice;
  const lotNumber = (existing?.lotNumber ?? 0) + 1;
  const now = Date.now();
  const countdownEndsAt = now + config.bidCountdownSeconds * 1000;

  const nextSession: AuctionSession = {
    id: tournament.id,
    tournamentId: tournament.id,
    status: existing?.status === 'paused' ? 'paused' : 'live',
    mode: config.auctionMode,
    roundNumber: existing?.roundNumber ?? 1,
    currentPlayerId: player.id,
    currentBidAmount: basePrice,
    highestBidderFranchiseId: null,
    highestBidderUserUid: null,
    countdownEndsAt,
    countdownDurationSeconds: config.bidCountdownSeconds,
    lotNumber,
    lastActionSummary: `Lot #${lotNumber}: ${player.fullName} opened at ${basePrice}`,
    updatedBy: actor.uid,
    updatedAt: now,
  };

  const updates: Record<string, unknown> = {
    [`auctions/${tournament.id}`]: nextSession,
    [`players/${tournament.id}/${player.id}/auctionStatus`]: 'on_block',
    [`players/${tournament.id}/${player.id}/basePrice`]: basePrice,
    [`players/${tournament.id}/${player.id}/updatedAt`]: now,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'SELECT_AUCTION_PLAYER',
    entityType: 'auction',
    entityId: player.id,
    summary: `Placed ${player.fullName} on auction block (Lot #${lotNumber}, Base ${basePrice})`,
  });
  await update(ref(db), updates);
}

export async function placeOpenBid(params: {
  tournament: Tournament;
  player: Player;
  franchise: Franchise;
  bidAmount: number;
  franchiseSquad: SquadEntry[];
  playerMap: Map<string, Player>;
  actor: UserProfile;
}): Promise<void> {
  const db = requireDb();
  const { tournament, player, franchise, bidAmount, franchiseSquad, playerMap, actor } = params;
  const config = normalizeTournamentConfig(tournament.config);

  const auctionRef = ref(db, `auctions/${tournament.id}`);
  const txResult = await runTransaction(auctionRef, (current: AuctionSession | null) => {
    const check = validateBidPlacement({
      auction: current,
      player,
      franchise,
      bidAmount,
      franchiseSquad,
      playerMap,
      config,
    });
    if (!check.valid || !current) {
      return undefined;
    }
    const now = Date.now();
    return {
      ...current,
      currentBidAmount: bidAmount,
      highestBidderFranchiseId: franchise.id,
      highestBidderUserUid: actor.uid,
      countdownEndsAt: now + config.bidCountdownSeconds * 1000,
      lastActionSummary: `${franchise.shortCode} bid ${bidAmount} for ${player.fullName}`,
      updatedBy: actor.uid,
      updatedAt: now,
    } satisfies AuctionSession;
  });

  if (!txResult.committed) {
    const currentSnap = await get(auctionRef);
    const check = validateBidPlacement({
      auction: currentSnap.val() as AuctionSession | null,
      player,
      franchise,
      bidAmount,
      franchiseSquad,
      playerMap,
      config,
    });
    throw new Error(check.reason ?? 'Bid was superseded by a newer concurrent bid.');
  }

  const bidRef = push(ref(db, `bids/${tournament.id}`));
  const bidId = bidRef.key!;
  const bidRecord: BidRecord = {
    id: bidId,
    auctionId: tournament.id,
    tournamentId: tournament.id,
    playerId: player.id,
    franchiseId: franchise.id,
    bidderUid: actor.uid,
    amount: bidAmount,
    roundNumber: txResult.snapshot.val()?.roundNumber ?? 1,
    timestamp: Date.now(),
  };

  const updates: Record<string, unknown> = {
    [`bids/${tournament.id}/${bidId}`]: bidRecord,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'PLACE_BID',
    entityType: 'auction',
    entityId: bidId,
    summary: `${franchise.shortCode} bid ${bidAmount} on ${player.fullName}`,
  });
  await update(ref(db), updates);
}

export async function finalizePlayerSale(params: {
  tournament: Tournament;
  player: Player;
  franchise: Franchise;
  salePrice: number;
  franchiseSquad: SquadEntry[];
  playerMap: Map<string, Player>;
  roundNumber: number;
  actor: UserProfile;
}): Promise<void> {
  const db = requireDb();
  const { tournament, player, franchise, salePrice, franchiseSquad, playerMap, roundNumber, actor } =
    params;
  const config = normalizeTournamentConfig(tournament.config);

  const preCheck = validateSaleCompletion({
    player,
    franchise,
    salePrice,
    franchiseSquad,
    playerMap,
    config,
  });
  if (!preCheck.valid) {
    throw new Error(preCheck.reason ?? 'Cannot complete player sale.');
  }

  // Transactionally deduct purseRemaining on the franchise first
  const purseRef = ref(db, `franchises/${tournament.id}/${franchise.id}/purseRemaining`);
  const purseTx = await runTransaction(purseRef, (currentPurse: number | null) => {
    if (typeof currentPurse !== 'number' || currentPurse < salePrice) {
      return undefined;
    }
    return currentPurse - salePrice;
  });

  if (!purseTx.committed) {
    throw new Error(`${franchise.shortCode} no longer has sufficient purse remaining.`);
  }

  const now = Date.now();
  const purchaseRef = push(ref(db, `purchases/${tournament.id}`));
  const purchaseId = purchaseRef.key!;

  const squadEntry: SquadEntry = {
    playerId: player.id,
    franchiseId: franchise.id,
    tournamentId: tournament.id,
    acquiredPrice: salePrice,
    acquisitionType: 'auction',
    acquiredAt: now,
  };

  const purchase: PurchaseRecord = {
    id: purchaseId,
    tournamentId: tournament.id,
    playerId: player.id,
    playerName: player.fullName,
    franchiseId: franchise.id,
    price: salePrice,
    acquisitionType: 'auction',
    roundNumber,
    status: 'active',
    recordedByUid: actor.uid,
    timestamp: now,
  };

  const updates: Record<string, unknown> = {
    [`players/${tournament.id}/${player.id}/auctionStatus`]: 'sold',
    [`players/${tournament.id}/${player.id}/soldToFranchiseId`]: franchise.id,
    [`players/${tournament.id}/${player.id}/soldPrice`]: salePrice,
    [`players/${tournament.id}/${player.id}/updatedAt`]: now,
    [`squads/${tournament.id}/${franchise.id}/${player.id}`]: squadEntry,
    [`purchases/${tournament.id}/${purchaseId}`]: purchase,
    [`franchises/${tournament.id}/${franchise.id}/updatedAt`]: now,
    [`auctions/${tournament.id}/currentPlayerId`]: null,
    [`auctions/${tournament.id}/currentBidAmount`]: 0,
    [`auctions/${tournament.id}/highestBidderFranchiseId`]: null,
    [`auctions/${tournament.id}/highestBidderUserUid`]: null,
    [`auctions/${tournament.id}/countdownEndsAt`]: null,
    [`auctions/${tournament.id}/lastActionSummary`]: `SOLD: ${player.fullName} to ${franchise.shortCode} for ${salePrice}`,
    [`auctions/${tournament.id}/updatedBy`]: actor.uid,
    [`auctions/${tournament.id}/updatedAt`]: now,
  };

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'PLAYER_SOLD',
    entityType: 'auction',
    entityId: player.id,
    summary: `SOLD ${player.fullName} to ${franchise.name} (${franchise.shortCode}) for ${salePrice}`,
  });

  await update(ref(db), updates);
}

export async function markPlayerAuctionOutcome(
  tournamentId: string,
  player: Player,
  outcome: 'unsold' | 'withdrawn',
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const updates: Record<string, unknown> = {
    [`players/${tournamentId}/${player.id}/auctionStatus`]: outcome,
    [`players/${tournamentId}/${player.id}/updatedAt`]: now,
    [`auctions/${tournamentId}/currentPlayerId`]: null,
    [`auctions/${tournamentId}/currentBidAmount`]: 0,
    [`auctions/${tournamentId}/highestBidderFranchiseId`]: null,
    [`auctions/${tournamentId}/highestBidderUserUid`]: null,
    [`auctions/${tournamentId}/countdownEndsAt`]: null,
    [`auctions/${tournamentId}/lastActionSummary`]: `${outcome.toUpperCase()}: ${player.fullName}`,
    [`auctions/${tournamentId}/updatedBy`]: actor.uid,
    [`auctions/${tournamentId}/updatedAt`]: now,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: outcome === 'unsold' ? 'PLAYER_UNSOLD' : 'PLAYER_WITHDRAWN',
    entityType: 'auction',
    entityId: player.id,
    summary: `Marked ${player.fullName} as ${outcome.toUpperCase()}`,
  });
  await update(ref(db), updates);
}

export async function reopenPlayerWithAudit(params: {
  tournamentId: string;
  player: Player;
  reason: string;
  actor: UserProfile;
}): Promise<void> {
  const db = requireDb();
  const { tournamentId, player, reason, actor } = params;
  if (!reason.trim()) {
    throw new Error('A correction reason is required to reopen a player lot.');
  }

  const now = Date.now();
  const updates: Record<string, unknown> = {
    [`players/${tournamentId}/${player.id}/auctionStatus`]: 'registered',
    [`players/${tournamentId}/${player.id}/soldToFranchiseId`]: null,
    [`players/${tournamentId}/${player.id}/soldPrice`]: null,
    [`players/${tournamentId}/${player.id}/updatedAt`]: now,
  };

  if (player.auctionStatus === 'sold' && player.soldToFranchiseId && player.soldPrice) {
    const fId = player.soldToFranchiseId;
    const refund = player.soldPrice;
    const purseRef = ref(db, `franchises/${tournamentId}/${fId}/purseRemaining`);
    await runTransaction(purseRef, (curr: number | null) =>
      typeof curr === 'number' ? curr + refund : refund
    );
    updates[`squads/${tournamentId}/${fId}/${player.id}`] = null;

    const purchasesSnap = await get(ref(db, `purchases/${tournamentId}`));
    const purchases = purchasesSnap.val() as Record<string, PurchaseRecord> | null;
    if (purchases) {
      for (const [purId, pur] of Object.entries(purchases)) {
        if (pur.playerId === player.id && pur.status === 'active') {
          updates[`purchases/${tournamentId}/${purId}/status`] = 'reverted';
        }
      }
    }
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'REOPEN_PLAYER_CORRECTION',
    entityType: 'auction',
    entityId: player.id,
    previousValueSummary: `status=${player.auctionStatus}, franchise=${player.soldToFranchiseId ?? 'none'}, price=${player.soldPrice ?? 0}`,
    reason: reason.trim(),
    summary: `Reopened ${player.fullName} to registered pool (was ${player.auctionStatus})`,
  });

  await update(ref(db), updates);
}

export async function startNextAuctionRound(
  tournament: Tournament,
  unsoldPlayers: Player[],
  nextRoundNumber: number,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const config = normalizeTournamentConfig(tournament.config);
  if (!config.allowUnsoldReentry) {
    throw new Error('Unsold player re-entry is disabled in tournament configuration.');
  }
  if (nextRoundNumber > config.maxAuctionRounds) {
    throw new Error(`Maximum configured auction rounds (${config.maxAuctionRounds}) reached.`);
  }

  const now = Date.now();
  const roundRef = push(ref(db, `auctionRounds/${tournament.id}`));
  const roundId = roundRef.key!;
  const roundRecord: AuctionRound = {
    id: roundId,
    tournamentId: tournament.id,
    roundNumber: nextRoundNumber,
    label: `Accelerated Re-Entry Round ${nextRoundNumber}`,
    status: 'active',
    includesUnsold: true,
    createdAt: now,
    updatedAt: now,
  };

  const updates: Record<string, unknown> = {
    [`auctionRounds/${tournament.id}/${roundId}`]: roundRecord,
    [`auctions/${tournament.id}/roundNumber`]: nextRoundNumber,
    [`auctions/${tournament.id}/status`]: 'live',
    [`auctions/${tournament.id}/updatedBy`]: actor.uid,
    [`auctions/${tournament.id}/updatedAt`]: now,
  };

  for (const p of unsoldPlayers) {
    if (p.auctionStatus === 'unsold') {
      updates[`players/${tournament.id}/${p.id}/auctionStatus`] = 'registered';
      updates[`players/${tournament.id}/${p.id}/auctionRound`] = nextRoundNumber;
      updates[`players/${tournament.id}/${p.id}/updatedAt`] = now;
    }
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'START_AUCTION_ROUND',
    entityType: 'auction',
    entityId: roundId,
    summary: `Opened Round ${nextRoundNumber} with ${unsoldPlayers.length} unsold player(s) returning`,
  });

  await update(ref(db), updates);
}

export async function retainPlayerForFranchise(params: {
  tournament: Tournament;
  franchise: Franchise;
  player: Player;
  retainedPrice: number;
  currentRetainedCount: number;
  actor: UserProfile;
}): Promise<void> {
  const db = requireDb();
  const { tournament, franchise, player, retainedPrice, currentRetainedCount, actor } = params;
  const config = normalizeTournamentConfig(tournament.config);

  if (!config.allowPlayerRetention) {
    throw new Error('Player retention is disabled for this tournament.');
  }
  if (currentRetainedCount >= config.maxRetentionsPerFranchise) {
    throw new Error(`Maximum retentions (${config.maxRetentionsPerFranchise}) reached for ${franchise.shortCode}.`);
  }
  if (player.auctionStatus !== 'registered') {
    throw new Error('Only registered unacquired players can be retained.');
  }
  if (retainedPrice <= 0 || retainedPrice > franchise.purseRemaining) {
    throw new Error('Retention price exceeds available franchise purse.');
  }

  const purseRef = ref(db, `franchises/${tournament.id}/${franchise.id}/purseRemaining`);
  const tx = await runTransaction(purseRef, (curr: number | null) => {
    if (typeof curr !== 'number' || curr < retainedPrice) return undefined;
    return curr - retainedPrice;
  });
  if (!tx.committed) {
    throw new Error('Purse update failed during retention.');
  }

  const now = Date.now();
  const retRef = push(ref(db, `retentions/${tournament.id}`));
  const retId = retRef.key!;
  const purRef = push(ref(db, `purchases/${tournament.id}`));
  const purId = purRef.key!;

  const retention: RetentionRecord = {
    id: retId,
    tournamentId: tournament.id,
    playerId: player.id,
    franchiseId: franchise.id,
    retainedPrice,
    retainedByUid: actor.uid,
    timestamp: now,
  };

  const squadEntry: SquadEntry = {
    playerId: player.id,
    franchiseId: franchise.id,
    tournamentId: tournament.id,
    acquiredPrice: retainedPrice,
    acquisitionType: 'retained',
    acquiredAt: now,
  };

  const purchase: PurchaseRecord = {
    id: purId,
    tournamentId: tournament.id,
    playerId: player.id,
    playerName: player.fullName,
    franchiseId: franchise.id,
    price: retainedPrice,
    acquisitionType: 'retained',
    roundNumber: 0,
    status: 'active',
    recordedByUid: actor.uid,
    timestamp: now,
  };

  const updates: Record<string, unknown> = {
    [`retentions/${tournament.id}/${retId}`]: retention,
    [`squads/${tournament.id}/${franchise.id}/${player.id}`]: squadEntry,
    [`purchases/${tournament.id}/${purId}`]: purchase,
    [`franchises/${tournament.id}/${franchise.id}/retainedCount`]: currentRetainedCount + 1,
    [`franchises/${tournament.id}/${franchise.id}/updatedAt`]: now,
    [`players/${tournament.id}/${player.id}/auctionStatus`]: 'retained',
    [`players/${tournament.id}/${player.id}/soldToFranchiseId`]: franchise.id,
    [`players/${tournament.id}/${player.id}/soldPrice`]: retainedPrice,
    [`players/${tournament.id}/${player.id}/updatedAt`]: now,
  };

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'RETAIN_PLAYER',
    entityType: 'retention',
    entityId: retId,
    summary: `${franchise.shortCode} retained ${player.fullName} for ${retainedPrice}`,
  });

  await update(ref(db), updates);
}

// ---------- Draft Mode ----------
export async function publishRandomDraftRoundOrder(
  tournamentId: string,
  roundNumber: number,
  franchises: Franchise[],
  actor: UserProfile
): Promise<DraftOrderRound> {
  const db = requireDb();
  const roundRef = ref(db, `draftOrders/${tournamentId}/rounds/${roundNumber}`);
  const existingSnap = await get(roundRef);
  const existing = existingSnap.val() as DraftOrderRound | null;

  if (existing && Object.keys(existing.selections ?? {}).length > 0) {
    throw new Error('Draft order is locked because selections have already started in this round.');
  }

  const activeIds = franchises.filter((f) => f.status === 'active').map((f) => f.id);
  if (activeIds.length < 2) {
    throw new Error('At least 2 active franchises are required to publish a draft order.');
  }

  const { franchiseOrder, seedNote } = generateRandomDraftOrder(activeIds);
  const now = Date.now();
  const round: DraftOrderRound = {
    roundNumber,
    tournamentId,
    status: 'active',
    franchiseOrder,
    currentTurnIndex: 0,
    selections: {},
    seedNote,
    publishedAt: now,
    updatedAt: now,
  };

  const updates: Record<string, unknown> = {
    [`draftOrders/${tournamentId}/rounds/${roundNumber}`]: round,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'PUBLISH_DRAFT_ORDER',
    entityType: 'draft',
    entityId: `${tournamentId}_round_${roundNumber}`,
    summary: `Published randomized Draft Round #${roundNumber} order (${franchiseOrder.length} franchises)`,
  });

  await update(ref(db), updates);
  return round;
}

export async function setDraftRoundPauseState(
  tournamentId: string,
  roundNumber: number,
  paused: boolean,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`draftOrders/${tournamentId}/rounds/${roundNumber}/status`]: paused ? 'paused' : 'active',
    [`draftOrders/${tournamentId}/rounds/${roundNumber}/updatedAt`]: Date.now(),
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: paused ? 'PAUSE_DRAFT_ROUND' : 'RESUME_DRAFT_ROUND',
    entityType: 'draft',
    entityId: `${tournamentId}_round_${roundNumber}`,
    summary: `${paused ? 'Paused' : 'Resumed'} Draft Round #${roundNumber}`,
  });
  await update(ref(db), updates);
}

export async function executeDraftSelection(params: {
  tournament: Tournament;
  roundNumber: number;
  franchise: Franchise;
  player: Player;
  franchiseSquad: SquadEntry[];
  playerMap: Map<string, Player>;
  actor: UserProfile;
}): Promise<void> {
  const db = requireDb();
  const { tournament, roundNumber, franchise, player, franchiseSquad, playerMap, actor } = params;
  const config = normalizeTournamentConfig(tournament.config);
  const roundRef = ref(db, `draftOrders/${tournament.id}/rounds/${roundNumber}`);

  const pickTx = await runTransaction(roundRef, (curr: DraftOrderRound | null) => {
    const check = validateDraftPick({
      draftRound: curr,
      franchise,
      player,
      franchiseSquad,
      playerMap,
      config,
    });
    if (!check.valid || !curr) return undefined;

    const pickIdx = curr.currentTurnIndex;
    const selection: DraftSelection = {
      pickIndex: pickIdx,
      franchiseId: franchise.id,
      playerId: player.id,
      price: player.basePrice,
      pickedByUid: actor.uid,
      pickedAt: Date.now(),
    };
    const nextIdx = pickIdx + 1;
    const isComplete = nextIdx >= curr.franchiseOrder.length;

    return {
      ...curr,
      selections: {
        ...(curr.selections ?? {}),
        [`pick_${pickIdx}`]: selection,
      },
      currentTurnIndex: nextIdx,
      status: isComplete ? 'completed' : 'active',
      updatedAt: Date.now(),
    } satisfies DraftOrderRound;
  });

  if (!pickTx.committed) {
    const snap = await get(roundRef);
    const check = validateDraftPick({
      draftRound: snap.val() as DraftOrderRound | null,
      franchise,
      player,
      franchiseSquad,
      playerMap,
      config,
    });
    throw new Error(check.reason ?? 'Draft pick conflicted with another concurrent pick.');
  }

  const purseRef = ref(db, `franchises/${tournament.id}/${franchise.id}/purseRemaining`);
  await runTransaction(purseRef, (curr: number | null) =>
    typeof curr === 'number' && curr >= player.basePrice ? curr - player.basePrice : curr
  );

  const now = Date.now();
  const purRef = push(ref(db, `purchases/${tournament.id}`));
  const purId = purRef.key!;

  const updates: Record<string, unknown> = {
    [`players/${tournament.id}/${player.id}/auctionStatus`]: 'sold',
    [`players/${tournament.id}/${player.id}/soldToFranchiseId`]: franchise.id,
    [`players/${tournament.id}/${player.id}/soldPrice`]: player.basePrice,
    [`players/${tournament.id}/${player.id}/updatedAt`]: now,
    [`squads/${tournament.id}/${franchise.id}/${player.id}`]: {
      playerId: player.id,
      franchiseId: franchise.id,
      tournamentId: tournament.id,
      acquiredPrice: player.basePrice,
      acquisitionType: 'draft',
      acquiredAt: now,
    } satisfies SquadEntry,
    [`purchases/${tournament.id}/${purId}`]: {
      id: purId,
      tournamentId: tournament.id,
      playerId: player.id,
      playerName: player.fullName,
      franchiseId: franchise.id,
      price: player.basePrice,
      acquisitionType: 'draft',
      roundNumber,
      status: 'active',
      recordedByUid: actor.uid,
      timestamp: now,
    } satisfies PurchaseRecord,
  };

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DRAFT_PICK',
    entityType: 'draft',
    entityId: player.id,
    summary: `Draft Round #${roundNumber}: ${franchise.shortCode} picked ${player.fullName} (${player.basePrice})`,
  });

  await update(ref(db), updates);
}

// ---------- Match Management & Fixture Generation ----------
export async function createMatch(
  tournamentId: string,
  draft: FixtureDraft,
  actor: UserProfile,
  options?: { chiefScorerUid?: string | null; assignedScorerUids?: Record<string, boolean> }
): Promise<Match> {
  const db = requireDb();
  const mRef = push(ref(db, `matches/${tournamentId}`));
  const id = mRef.key!;
  const now = Date.now();

  const match: Match = {
    id,
    tournamentId,
    matchType: draft.matchType ?? 'tournament',
    matchNumber: draft.matchNumber,
    stage: draft.stage,
    roundLabel: draft.roundLabel,
    homeFranchiseId: draft.homeFranchiseId,
    awayFranchiseId: draft.awayFranchiseId,
    venue: draft.venue,
    scheduledDate: draft.scheduledDate,
    scheduledTime: draft.scheduledTime,
    scheduledAt: draft.scheduledAt,
    oversPerInnings: draft.oversPerInnings,
    powerplayOvers: draft.powerplayOvers,
    maxOversPerBowler: draft.maxOversPerBowler,
    playingTeamSize: draft.playingTeamSize ?? 11,
    testConfig: draft.testConfig ?? null,
    status: 'scheduled',
    assignedScorerUids: options?.assignedScorerUids ?? {},
    chiefScorerUid: options?.chiefScorerUid ?? null,
    isScorecardLocked: false,
    currentInningsNumber: 1,
    createdAt: now,
    updatedAt: now,
  };

  const updates: Record<string, unknown> = {
    [`matches/${tournamentId}/${id}`]: match,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'CREATE_MATCH',
    entityType: 'match',
    entityId: id,
    summary: `Scheduled Match #${match.matchNumber} (${match.stage})`,
  });
  await update(ref(db), updates);
  return match;
}

export async function createBulkFixtures(
  tournamentId: string,
  drafts: FixtureDraft[],
  actor: UserProfile
): Promise<number> {
  const db = requireDb();
  const now = Date.now();
  const updates: Record<string, unknown> = {};
  let count = 0;

  for (const draft of drafts) {
    const mRef = push(ref(db, `matches/${tournamentId}`));
    const id = mRef.key;
    if (!id) continue;
    updates[`matches/${tournamentId}/${id}`] = {
      id,
      tournamentId,
      matchType: draft.matchType ?? 'tournament',
      matchNumber: draft.matchNumber,
      stage: draft.stage,
      roundLabel: draft.roundLabel,
      homeFranchiseId: draft.homeFranchiseId,
      awayFranchiseId: draft.awayFranchiseId,
      venue: draft.venue,
      scheduledDate: draft.scheduledDate,
      scheduledTime: draft.scheduledTime,
      scheduledAt: draft.scheduledAt,
      oversPerInnings: draft.oversPerInnings,
      powerplayOvers: draft.powerplayOvers,
      maxOversPerBowler: draft.maxOversPerBowler,
      playingTeamSize: draft.playingTeamSize ?? 11,
      testConfig: draft.testConfig ?? null,
      status: 'scheduled',
      assignedScorerUids: {},
      chiefScorerUid: null,
      isScorecardLocked: false,
      currentInningsNumber: 1,
      createdAt: now,
      updatedAt: now,
    } satisfies Match;
    count += 1;
  }

  if (count > 0) {
    addAtomicAuditLog(db, updates, {
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'GENERATE_FIXTURES',
      entityType: 'match',
      entityId: tournamentId,
      summary: `Generated ${count} scheduled fixtures`,
    });
    await update(ref(db), updates);
  }
  return count;
}

function isStandaloneContext(
  tournamentId: string,
  match?: Pick<Match, 'isStandalone' | 'tournamentId'> | null
): boolean {
  return (
    tournamentId === STANDALONE_TOURNAMENT_ID ||
    Boolean(match?.isStandalone) ||
    match?.tournamentId === STANDALONE_TOURNAMENT_ID
  );
}

function canWriteMatchRecord(actor: UserProfile): boolean {
  return actor.role === 'admin' || actor.scorerTier === 'chief_scorer';
}

export async function updateMatchDetails(
  tournamentId: string,
  matchId: string,
  patch: Partial<Match>,
  actor: UserProfile,
  auditSummary: string,
  reason?: string
): Promise<void> {
  const db = requireDb();
  const isStandalone = tournamentId === STANDALONE_TOURNAMENT_ID;
  const matchBase = isStandalone
    ? `standaloneMatches/${matchId}`
    : `matches/${tournamentId}/${matchId}`;
  const updates: Record<string, unknown> = {
    [`${matchBase}/updatedAt`]: Date.now(),
  };
  for (const [k, v] of Object.entries(patch)) {
    updates[`${matchBase}/${k}`] = v;
  }
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'UPDATE_MATCH',
    entityType: isStandalone ? 'standalone_match' : 'match',
    entityId: matchId,
    reason,
    summary: auditSummary,
  });
  await update(ref(db), updates);
}

export async function applyRainRevisionToMatch(
  tournamentId: string,
  match: Match,
  revisedOvers: number,
  revisedTarget: number,
  reason: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const isStandalone = isStandaloneContext(tournamentId, match);
  const matchBase = isStandalone
    ? `standaloneMatches/${match.id}`
    : `matches/${tournamentId}/${match.id}`;
  const inningsBase = isStandalone
    ? `standaloneInnings/${match.id}`
    : `innings/${tournamentId}/${match.id}`;

  const revision: RainRevision = {
    revisedOvers,
    revisedTarget,
    reason: reason.trim(),
    updatedByUid: actor.uid,
    updatedAt: now,
  };
  const updates: Record<string, unknown> = {
    [`${matchBase}/rainRevision`]: revision,
    [`${matchBase}/oversPerInnings`]: revisedOvers,
    [`${matchBase}/updatedAt`]: now,
  };
  if (match.currentInningsNumber === 2) {
    updates[`${inningsBase}/inn_2/targetRuns`] = revisedTarget;
    updates[`${inningsBase}/inn_2/maxBalls`] = revisedOvers * 6;
  }
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'RAIN_REVISION',
    entityType: isStandalone ? 'standalone_match' : 'match',
    entityId: match.id,
    reason,
    summary: `Applied rain revision to Match #${match.matchNumber}: ${revisedOvers} overs, Target ${revisedTarget}`,
  });
  await update(ref(db), updates);
}

// ---------- Live Ball-by-Ball Scoring & Super Over ----------
export async function startMatchInnings(params: {
  tournament: Tournament;
  match: Match;
  inningsNumber: 1 | 2 | 3 | 4;
  battingFranchiseId: string;
  bowlingFranchiseId: string;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  targetRuns?: number | null;
  followOnInnings?: boolean;
  dayNumber?: number;
  sessionNumber?: number;
  sessionName?: string;
  actor: UserProfile;
}): Promise<Innings> {
  const db = requireDb();
  const config = normalizeTournamentConfig(params.tournament.config);
  const isTest = params.match.matchType === 'test';
  const overs = params.match.oversPerInnings ?? config.oversPerInnings;
  const maxBalls = isTest
    ? (params.match.testConfig?.oversPerDay ?? 90) * (params.match.testConfig?.durationDays ?? 5) * 6
    : overs * 6;
  const teamSize = getMatchPlayingTeamSize(params.match, config);
  const maxWickets = Math.max(1, teamSize - 1);
  const inningsId = `inn_${params.inningsNumber}`;
  const now = Date.now();
  const standalone = isStandaloneContext(params.tournament.id, params.match);

  const innings: Innings = {
    id: inningsId,
    matchId: params.match.id,
    tournamentId: params.tournament.id,
    inningsNumber: params.inningsNumber,
    battingFranchiseId: params.battingFranchiseId,
    bowlingFranchiseId: params.bowlingFranchiseId,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    maxBalls,
    maxWickets,
    isUnlimitedOvers: isTest,
    followOnInnings: Boolean(params.followOnInnings),
    dayNumber: params.dayNumber ?? params.match.testState?.currentDay ?? 1,
    ...(params.sessionNumber ? { sessionNumber: params.sessionNumber } : {}),
    ...(params.sessionName ? { sessionName: params.sessionName } : {}),
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0 },
    strikerId: params.strikerId,
    nonStrikerId: params.nonStrikerId,
    currentBowlerId: params.bowlerId,
    isSuperOver: false,
    isCompleted: false,
    allOut: false,
    targetRuns: params.targetRuns ?? null,
    updatedAt: now,
  };

  const inningsBase = standalone
    ? `standaloneInnings/${params.match.id}`
    : `innings/${params.tournament.id}/${params.match.id}`;
  const matchBase = standalone
    ? `standaloneMatches/${params.match.id}`
    : `matches/${params.tournament.id}/${params.match.id}`;

  const updates: Record<string, unknown> = {
    [`${inningsBase}/${inningsId}`]: innings,
  };

  if (canWriteMatchRecord(params.actor)) {
    updates[`${matchBase}/status`] = 'live';
    updates[`${matchBase}/currentInningsNumber`] = params.inningsNumber;
    updates[`${matchBase}/updatedAt`] = now;
    if (isTest && params.followOnInnings) {
      updates[`${matchBase}/testState/followOnEnforced`] = true;
    }
  }

  addAtomicAuditLog(db, updates, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    action: 'START_INNINGS',
    entityType: 'scoring',
    entityId: `${params.match.id}_${inningsId}`,
    summary: `Started Innings ${params.inningsNumber} for Match #${params.match.matchNumber}`,
  });

  await update(ref(db), updates);
  return innings;
}

export async function declareTestInnings(params: {
  tournament: Tournament;
  match: Match;
  innings: Innings;
  actor: UserProfile;
}): Promise<void> {
  const db = requireDb();
  const { tournament, match, innings, actor } = params;
  if (match.isScorecardLocked && actor.role !== 'admin') {
    throw new Error('Match scorecard is locked by Admin.');
  }
  const now = Date.now();
  const standalone = isStandaloneContext(tournament.id, match);
  const inningsBase = standalone
    ? `standaloneInnings/${match.id}`
    : `innings/${tournament.id}/${match.id}`;
  const matchBase = standalone
    ? `standaloneMatches/${match.id}`
    : `matches/${tournament.id}/${match.id}`;

  const updates: Record<string, unknown> = {
    [`${inningsBase}/${innings.id}/declared`]: true,
    [`${inningsBase}/${innings.id}/declaredAtTimestamp`]: now,
    [`${inningsBase}/${innings.id}/isCompleted`]: true,
    [`${inningsBase}/${innings.id}/updatedAt`]: now,
  };

  if (canWriteMatchRecord(actor)) {
    updates[`${matchBase}/status`] = 'innings_break';
    updates[`${matchBase}/updatedAt`] = now;
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DECLARE_INNINGS',
    entityType: 'scoring',
    entityId: `${match.id}_${innings.id}`,
    summary: `Declared Innings ${innings.inningsNumber} closed at ${innings.runs}/${innings.wickets} on Match #${match.matchNumber}`,
  });

  await update(ref(db), updates);
}

export async function recordBallAndSyncInnings(params: {
  tournament: Tournament;
  match: Match;
  innings: Innings;
  existingInningsBalls: BallEvent[];
  runsBat: number;
  extraType: ExtraType;
  extraRuns?: number;
  isWicket: boolean;
  dismissalType?: DismissalType | null;
  dismissedPlayerId?: string | null;
  fielderPlayerId?: string | null;
  commentary?: string;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  playerNames: Map<string, string>;
  actor: UserProfile;
  correctionReason?: string;
  clientOpId?: string;
}): Promise<{ ball: BallEvent; nextInnings: Innings }> {
  const db = requireDb();
  const { tournament, match, innings, existingInningsBalls, actor } = params;
  if (match.isScorecardLocked && actor.role !== 'admin') {
    throw new Error('Match scorecard is locked by Admin. Corrections require Admin approval.');
  }
  if (
    params.clientOpId &&
    existingInningsBalls.some((b) => b.clientOpId && b.clientOpId === params.clientOpId)
  ) {
    throw new Error('Duplicate ball delivery blocked (operation already recorded).');
  }

  const config = normalizeTournamentConfig(tournament.config);
  const standalone = isStandaloneContext(tournament.id, match);
  const teamSize = getMatchPlayingTeamSize(match, config);
  const isUnlimitedOvers = match.matchType === 'test' || Boolean(innings.isUnlimitedOvers);
  const maxWickets = innings.isSuperOver ? 2 : Math.max(1, teamSize - 1);

  const preCheckSummary = computeInningsStateFromBalls(existingInningsBalls, {
    maxBalls: innings.maxBalls,
    maxWickets,
    targetRuns: innings.targetRuns,
    config,
  });

  // Enforce bowler over quota on limited-overs deliveries (regulation innings)
  if (!innings.isSuperOver && params.extraType !== 'penalty') {
    if (!isUnlimitedOvers) {
      const maxBowlerOvers = match.maxOversPerBowler ?? config.maxOversPerBowler;
      const bowlerLegalBalls = preCheckSummary.bowling[params.bowlerId]?.legalBalls ?? 0;
      if (bowlerLegalBalls >= maxBowlerOvers * 6) {
        throw new Error(`Bowler has reached the quota of ${maxBowlerOvers} overs.`);
      }
    }
    if (
      preCheckSummary.legalBalls > 0 &&
      preCheckSummary.legalBalls % 6 === 0 &&
      preCheckSummary.lastCompletedBowlerId === params.bowlerId
    ) {
      throw new Error('A bowler cannot bowl two consecutive overs.');
    }
  }

  const ballEventsBase = standalone
    ? `standaloneBallEvents/${match.id}`
    : `ballEvents/${tournament.id}/${match.id}`;
  const inningsBase = standalone
    ? `standaloneInnings/${match.id}`
    : `innings/${tournament.id}/${match.id}`;
  const scorecardsBase = standalone
    ? `standaloneScorecards/${match.id}`
    : `scorecards/${tournament.id}/${match.id}`;
  const superOversBase = standalone
    ? `standaloneSuperOvers/${match.id}`
    : `superOvers/${tournament.id}/${match.id}`;
  const matchBase = standalone
    ? `standaloneMatches/${match.id}`
    : `matches/${tournament.id}/${match.id}`;

  const ballRef = push(ref(db, ballEventsBase));
  const ballId = ballRef.key!;
  const seq =
    existingInningsBalls.reduce((max, b) => Math.max(max, b.sequenceNumber), 0) + 1;

  const ball: BallEvent = {
    ...createBallEventDraft({
      id: ballId,
      matchId: match.id,
      tournamentId: tournament.id,
      innings,
      sequenceNumber: seq,
      strikerPlayerId: params.strikerId,
      nonStrikerPlayerId: params.nonStrikerId,
      bowlerPlayerId: params.bowlerId,
      runsBat: params.runsBat,
      extraType: params.extraType,
      extraRuns: params.extraRuns,
      isWicket: params.isWicket,
      dismissalType: params.dismissalType,
      dismissedPlayerId: params.dismissedPlayerId,
      fielderPlayerId: params.fielderPlayerId,
      commentary: params.commentary,
      recordedByUid: actor.uid,
      config,
      playerNames: params.playerNames,
    }),
    ...(params.clientOpId ? { clientOpId: params.clientOpId } : {}),
  };

  const allInningsBalls = [...existingInningsBalls, ball];
  const computed = computeInningsStateFromBalls(allInningsBalls, {
    maxBalls: innings.maxBalls,
    maxWickets,
    targetRuns: innings.targetRuns,
    config,
    initialStrikerId: params.strikerId,
    initialNonStrikerId: params.nonStrikerId,
    playerNames: params.playerNames,
  });

  const now = Date.now();
  const nextInnings: Innings = {
    ...innings,
    runs: computed.runs,
    wickets: computed.wickets,
    legalBalls: computed.legalBalls,
    extras: computed.extras,
    strikerId: computed.suggestedStrikerId,
    nonStrikerId: computed.suggestedNonStrikerId,
    currentBowlerId:
      ball.isLegalDelivery && computed.legalBalls % 6 === 0 ? null : params.bowlerId,
    previousBowlerId:
      ball.isLegalDelivery && computed.legalBalls % 6 === 0
        ? params.bowlerId
        : (innings.previousBowlerId ?? null),
    allOut: computed.isAllOut,
    isCompleted: computed.isCompleted || Boolean(innings.declared),
    updatedAt: now,
  };

  const scorecard: Scorecard = {
    matchId: match.id,
    tournamentId: tournament.id,
    inningsId: innings.id,
    inningsNumber: innings.inningsNumber,
    isSuperOver: innings.isSuperOver,
    runs: computed.runs,
    wickets: computed.wickets,
    legalBalls: computed.legalBalls,
    extras: computed.extras,
    batting: computed.batting,
    bowling: computed.bowling,
    partnerships: computed.partnerships,
    fallOfWickets: computed.fallOfWickets,
    updatedAt: now,
  };

  const updates: Record<string, unknown> = {
    [`${ballEventsBase}/${ballId}`]: ball,
    [`${inningsBase}/${innings.id}`]: nextInnings,
    [`${scorecardsBase}/${innings.id}`]: scorecard,
  };

  if (!standalone) {
    updates[`partnerships/${tournament.id}/${match.id}/${innings.id}`] = computed.partnerships;
    updates[`fallOfWickets/${tournament.id}/${match.id}/${innings.id}`] = computed.fallOfWickets;
  }

  if (canWriteMatchRecord(actor)) {
    updates[`${matchBase}/updatedAt`] = now;
    if (!innings.isSuperOver && computed.isCompleted) {
      const totalAllowedInn = match.matchType === 'test' ? (match.testConfig?.inningsPerTeam === 1 ? 2 : 4) : 2;
      if (innings.inningsNumber < totalAllowedInn) {
        updates[`${matchBase}/status`] = 'innings_break';
      }
    }
  }

  if (innings.isSuperOver && innings.superOverNumber) {
    if (innings.inningsNumber === 1) {
      updates[`${superOversBase}/${innings.superOverNumber}/innings1Runs`] = computed.runs;
      updates[`${superOversBase}/${innings.superOverNumber}/innings1Wickets`] = computed.wickets;
      updates[`${superOversBase}/${innings.superOverNumber}/innings1LegalBalls`] = computed.legalBalls;
    } else {
      updates[`${superOversBase}/${innings.superOverNumber}/innings2Runs`] = computed.runs;
      updates[`${superOversBase}/${innings.superOverNumber}/innings2Wickets`] = computed.wickets;
      updates[`${superOversBase}/${innings.superOverNumber}/innings2LegalBalls`] = computed.legalBalls;
    }
    updates[`${superOversBase}/${innings.superOverNumber}/updatedAt`] = now;
  }

  if (params.correctionReason) {
    addAtomicAuditLog(db, updates, {
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'SCORING_CORRECTION',
      entityType: 'scoring',
      entityId: ballId,
      reason: params.correctionReason,
      summary: `Recorded corrected ball on Match #${match.matchNumber}: ${ball.commentary ?? ''}`,
    });
  }

  await update(ref(db), updates);
  return { ball, nextInnings };
}

export async function undoLastBallWithAudit(params: {
  tournament: Tournament;
  match: Match;
  innings: Innings;
  existingInningsBalls: BallEvent[];
  reason: string;
  playerNames: Map<string, string>;
  actor: UserProfile;
}): Promise<void> {
  const db = requireDb();
  const { tournament, match, innings, existingInningsBalls, reason, playerNames, actor } = params;
  if (match.isScorecardLocked && actor.role !== 'admin') {
    throw new Error('Scorecard is locked by Admin.');
  }
  if (!reason.trim()) {
    throw new Error('Provide an audit reason before undoing a ball event.');
  }

  const sorted = [...existingInningsBalls].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  const removedBall = sorted.pop();
  if (!removedBall) {
    throw new Error('No ball events to undo in this innings.');
  }

  const config = normalizeTournamentConfig(tournament.config);
  const standalone = isStandaloneContext(tournament.id, match);
  const teamSize = getMatchPlayingTeamSize(match, config);
  const maxWickets = innings.isSuperOver ? 2 : Math.max(1, teamSize - 1);
  const computed = computeInningsStateFromBalls(sorted, {
    maxBalls: innings.maxBalls,
    maxWickets,
    targetRuns: innings.targetRuns,
    config,
    playerNames,
  });

  const now = Date.now();
  const nextInnings: Innings = {
    ...innings,
    runs: computed.runs,
    wickets: computed.wickets,
    legalBalls: computed.legalBalls,
    extras: computed.extras,
    strikerId: computed.suggestedStrikerId ?? removedBall.strikerPlayerId,
    nonStrikerId: computed.suggestedNonStrikerId ?? removedBall.nonStrikerPlayerId,
    currentBowlerId: removedBall.bowlerPlayerId,
    allOut: computed.isAllOut,
    isCompleted: computed.isCompleted || Boolean(innings.declared),
    updatedAt: now,
  };

  const scorecard: Scorecard = {
    matchId: match.id,
    tournamentId: tournament.id,
    inningsId: innings.id,
    inningsNumber: innings.inningsNumber,
    isSuperOver: innings.isSuperOver,
    runs: computed.runs,
    wickets: computed.wickets,
    legalBalls: computed.legalBalls,
    extras: computed.extras,
    batting: computed.batting,
    bowling: computed.bowling,
    partnerships: computed.partnerships,
    fallOfWickets: computed.fallOfWickets,
    updatedAt: now,
  };

  const ballEventsBase = standalone
    ? `standaloneBallEvents/${match.id}`
    : `ballEvents/${tournament.id}/${match.id}`;
  const inningsBase = standalone
    ? `standaloneInnings/${match.id}`
    : `innings/${tournament.id}/${match.id}`;
  const scorecardsBase = standalone
    ? `standaloneScorecards/${match.id}`
    : `scorecards/${tournament.id}/${match.id}`;
  const matchBase = standalone
    ? `standaloneMatches/${match.id}`
    : `matches/${tournament.id}/${match.id}`;

  const updates: Record<string, unknown> = {
    [`${ballEventsBase}/${removedBall.id}`]: null,
    [`${inningsBase}/${innings.id}`]: nextInnings,
    [`${scorecardsBase}/${innings.id}`]: scorecard,
  };

  if (!standalone) {
    updates[`partnerships/${tournament.id}/${match.id}/${innings.id}`] = computed.partnerships;
    updates[`fallOfWickets/${tournament.id}/${match.id}/${innings.id}`] = computed.fallOfWickets;
  }

  if (canWriteMatchRecord(actor)) {
    updates[`${matchBase}/updatedAt`] = now;
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'UNDO_BALL_EVENT',
    entityType: 'scoring',
    entityId: removedBall.id,
    previousValueSummary: `Ball #${removedBall.sequenceNumber}: ${removedBall.totalRuns} runs, wicket=${removedBall.isWicket}`,
    reason: reason.trim(),
    summary: `Undid ball #${removedBall.sequenceNumber} in Match #${match.matchNumber}`,
  });

  await update(ref(db), updates);
}

export async function startSuperOverRound(params: {
  tournamentId: string;
  match: Match;
  superOverNumber: number;
  firstBattingFranchiseId: string;
  secondBattingFranchiseId: string;
  striker1Id: string;
  nonStriker1Id: string;
  bowler1Id: string;
  actor: UserProfile;
}): Promise<SuperOverRecord> {
  const db = requireDb();
  const { tournamentId, match, superOverNumber, actor } = params;
  const standalone = isStandaloneContext(tournamentId, match);
  const now = Date.now();
  const soRecord: SuperOverRecord = {
    superOverNumber,
    matchId: match.id,
    tournamentId,
    status: 'active',
    firstBattingFranchiseId: params.firstBattingFranchiseId,
    secondBattingFranchiseId: params.secondBattingFranchiseId,
    innings1Runs: 0,
    innings1Wickets: 0,
    innings1LegalBalls: 0,
    innings2Runs: 0,
    innings2Wickets: 0,
    innings2LegalBalls: 0,
    winnerFranchiseId: null,
    summary: `Super Over #${superOverNumber} active`,
    updatedAt: now,
  };

  const inn1Id = `so_${superOverNumber}_1`;
  const inn1: Innings = {
    id: inn1Id,
    matchId: match.id,
    tournamentId,
    inningsNumber: 1,
    battingFranchiseId: params.firstBattingFranchiseId,
    bowlingFranchiseId: params.secondBattingFranchiseId,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    maxBalls: 6,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0 },
    strikerId: params.striker1Id,
    nonStrikerId: params.nonStriker1Id,
    currentBowlerId: params.bowler1Id,
    isSuperOver: true,
    superOverNumber,
    isCompleted: false,
    allOut: false,
    updatedAt: now,
  };

  const superOversBase = standalone
    ? `standaloneSuperOvers/${match.id}`
    : `superOvers/${tournamentId}/${match.id}`;
  const inningsBase = standalone
    ? `standaloneInnings/${match.id}`
    : `innings/${tournamentId}/${match.id}`;
  const matchBase = standalone
    ? `standaloneMatches/${match.id}`
    : `matches/${tournamentId}/${match.id}`;

  const updates: Record<string, unknown> = {
    [`${superOversBase}/${superOverNumber}`]: soRecord,
    [`${inningsBase}/${inn1Id}`]: inn1,
  };

  if (canWriteMatchRecord(actor)) {
    updates[`${matchBase}/status`] = 'super_over';
    updates[`${matchBase}/currentSuperOverNumber`] = superOverNumber;
    updates[`${matchBase}/updatedAt`] = now;
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'START_SUPER_OVER',
    entityType: 'super_over',
    entityId: `${match.id}_so_${superOverNumber}`,
    summary: `Initiated Super Over #${superOverNumber} for tied Match #${match.matchNumber}`,
  });

  await update(ref(db), updates);
  return soRecord;
}

export async function startSuperOverChaseInnings(params: {
  tournamentId: string;
  match: Match;
  superOver: SuperOverRecord;
  striker2Id: string;
  nonStriker2Id: string;
  bowler2Id: string;
  actor: UserProfile;
}): Promise<Innings> {
  const db = requireDb();
  const { tournamentId, match, superOver, actor } = params;
  const standalone = isStandaloneContext(tournamentId, match);
  const now = Date.now();
  const inn2Id = `so_${superOver.superOverNumber}_2`;
  const inn2: Innings = {
    id: inn2Id,
    matchId: match.id,
    tournamentId,
    inningsNumber: 2,
    battingFranchiseId: superOver.secondBattingFranchiseId,
    bowlingFranchiseId: superOver.firstBattingFranchiseId,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    maxBalls: 6,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, penalty: 0 },
    strikerId: params.striker2Id,
    nonStrikerId: params.nonStriker2Id,
    currentBowlerId: params.bowler2Id,
    isSuperOver: true,
    superOverNumber: superOver.superOverNumber,
    isCompleted: false,
    allOut: false,
    targetRuns: superOver.innings1Runs + 1,
    updatedAt: now,
  };

  const inningsBase = standalone
    ? `standaloneInnings/${match.id}`
    : `innings/${tournamentId}/${match.id}`;
  const matchBase = standalone
    ? `standaloneMatches/${match.id}`
    : `matches/${tournamentId}/${match.id}`;

  const updates: Record<string, unknown> = {
    [`${inningsBase}/${inn2Id}`]: inn2,
  };
  if (canWriteMatchRecord(actor)) {
    updates[`${matchBase}/updatedAt`] = now;
  }
  await update(ref(db), updates);
  return inn2;
}

export async function finalizeMatchAndStandings(params: {
  tournament: Tournament;
  match: Match;
  franchises: Franchise[];
  allMatches: Match[];
  players: Player[];
  inningsByMatch: Record<string, Innings[]>;
  ballsByMatch: Record<string, BallEvent[]>;
  superOverWinnerOverride?: {
    winnerFranchiseId: string | null;
    resultSummary: string;
    superOverNumber?: number;
    adminTieResolution?: boolean;
  };
  forceDraw?: boolean;
  playerOfMatchId?: string | null;
  actor: UserProfile;
}): Promise<void> {
  const db = requireDb();
  const { tournament, match, franchises, allMatches, players, inningsByMatch, ballsByMatch, actor } =
    params;

  const standalone = isStandaloneContext(tournament.id, match);
  const franchiseMap = new Map(franchises.map((f) => [f.id, f]));
  const matchInnings = (inningsByMatch[match.id] ?? []).filter((i) => !i.isSuperOver);
  const inn1 = matchInnings.find((i) => i.inningsNumber === 1) ?? null;
  const inn2 = matchInnings.find((i) => i.inningsNumber === 2) ?? null;

  let status: Match['status'] = 'completed';
  let winnerFranchiseId: string | null = null;
  let resultSummary = 'Match completed';
  let requiresSuperOver = false;
  let nextTestState = match.testState ?? null;

  if (params.superOverWinnerOverride) {
    status = 'completed';
    winnerFranchiseId = params.superOverWinnerOverride.winnerFranchiseId;
    resultSummary = params.superOverWinnerOverride.resultSummary;
  } else if (match.matchType === 'test') {
    const teamCodes = new Map<string, string>();
    for (const f of franchises) teamCodes.set(f.id, f.shortCode);
    if (match.homeTeamShortCode) teamCodes.set(match.homeFranchiseId, match.homeTeamShortCode);
    if (match.awayTeamShortCode) teamCodes.set(match.awayFranchiseId, match.awayTeamShortCode);

    const testEval = evaluateTestMatchOutcome({
      match,
      innings: matchInnings,
      teamShortCodesById: teamCodes,
      config: tournament.config,
      forceDraw: params.forceDraw,
    });
    status = testEval.status === 'paused' ? 'paused' : 'completed';
    winnerFranchiseId = testEval.winnerFranchiseId;
    resultSummary = testEval.resultSummary;
    nextTestState = {
      currentDay: match.testState?.currentDay ?? 1,
      followOnAvailable: testEval.followOnAvailable,
      followOnEnforced: Boolean(match.testState?.followOnEnforced),
      ...(match.testState?.followOnDeclined !== undefined
        ? { followOnDeclined: match.testState.followOnDeclined }
        : {}),
      leadSummary: testEval.leadSummary,
      outcomeType: testEval.outcomeType,
    };
  } else {
    const reg = evaluateRegulationMatchResult({
      innings1: inn1,
      innings2: inn2,
      match,
      franchisesById: franchiseMap,
      config: tournament.config,
    });
    status = reg.status;
    winnerFranchiseId = reg.winnerFranchiseId;
    resultSummary = reg.resultSummary;
    requiresSuperOver = reg.requiresSuperOver;
  }

  const now = Date.now();
  const updatedMatch: Match = {
    ...match,
    status,
    winnerFranchiseId,
    resultSummary,
    ...(nextTestState ? { testState: nextTestState } : {}),
    playerOfMatchId: params.playerOfMatchId ?? match.playerOfMatchId ?? null,
    superOverTieResolvedByAdmin: params.superOverWinnerOverride?.adminTieResolution ?? false,
    updatedAt: now,
  };

  if (standalone) {
    const updates: Record<string, unknown> = {
      [`standaloneMatches/${match.id}`]: updatedMatch,
    };
    if (
      params.superOverWinnerOverride?.superOverNumber &&
      params.superOverWinnerOverride.winnerFranchiseId
    ) {
      const soNum = params.superOverWinnerOverride.superOverNumber;
      updates[`standaloneSuperOvers/${match.id}/${soNum}/status`] = 'completed';
      updates[`standaloneSuperOvers/${match.id}/${soNum}/winnerFranchiseId`] =
        params.superOverWinnerOverride.winnerFranchiseId;
      updates[`standaloneSuperOvers/${match.id}/${soNum}/summary`] =
        params.superOverWinnerOverride.resultSummary;
    }

    addAtomicAuditLog(db, updates, {
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: requiresSuperOver ? 'MATCH_TIED_SUPER_OVER' : 'FINALIZE_STANDALONE_MATCH',
      entityType: 'standalone_match',
      entityId: match.id,
      summary: `Standalone Match #${match.matchNumber}: ${resultSummary}`,
    });

    await update(ref(db), updates);
    return;
  }

  const nextMatches = allMatches.map((m) => (m.id === match.id ? updatedMatch : m));
  const pointsRows = computePointsTableAndNRR({
    tournament,
    franchises,
    matches: nextMatches,
    inningsByMatch,
  });
  const statsRows = computeTournamentPlayerStats({
    tournamentId: tournament.id,
    players,
    matches: nextMatches,
    ballsByMatch,
    config: tournament.config,
  });

  const updates: Record<string, unknown> = {
    [`matches/${tournament.id}/${match.id}`]: updatedMatch,
  };

  if (params.superOverWinnerOverride?.superOverNumber && params.superOverWinnerOverride.winnerFranchiseId) {
    const soNum = params.superOverWinnerOverride.superOverNumber;
    updates[`superOvers/${tournament.id}/${match.id}/${soNum}/status`] = 'completed';
    updates[`superOvers/${tournament.id}/${match.id}/${soNum}/winnerFranchiseId`] =
      params.superOverWinnerOverride.winnerFranchiseId;
    updates[`superOvers/${tournament.id}/${match.id}/${soNum}/summary`] =
      params.superOverWinnerOverride.resultSummary;
  }

  for (const row of pointsRows) {
    updates[`pointsTable/${tournament.id}/${row.franchiseId}`] = row;
  }
  for (const st of statsRows) {
    updates[`playerStats/${tournament.id}/${st.playerId}`] = st;
    updates[`players/${tournament.id}/${st.playerId}/stats`] = {
      matches: st.matches,
      runs: st.runs,
      ballsFaced: st.ballsFaced,
      notOuts: st.notOuts,
      fours: st.fours,
      sixes: st.sixes,
      wickets: st.wickets,
      ballsBowled: st.ballsBowled,
      runsConceded: st.runsConceded,
      catches: st.catches,
      stumpings: st.stumpings,
      runOuts: st.runOuts,
      strikeRate: st.strikeRate,
      economy: st.economyRate,
      highestScore: st.highestScoreDisplay,
      bestBowling: st.bestBowlingDisplay,
    };
  }

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: requiresSuperOver ? 'MATCH_TIED_SUPER_OVER' : 'FINALIZE_MATCH',
    entityType: 'match',
    entityId: match.id,
    summary: `Match #${match.matchNumber}: ${resultSummary}`,
  });

  await update(ref(db), updates);
}

export async function finalizeSuperOverWithResult(params: {
  tournament: Tournament;
  match: Match;
  superOver: SuperOverRecord;
  franchises: Franchise[];
  allMatches: Match[];
  players: Player[];
  inningsByMatch: Record<string, Innings[]>;
  ballsByMatch: Record<string, BallEvent[]>;
  playerOfMatchId?: string | null;
  actor: UserProfile;
}): Promise<{ status: SuperOverRecord['status']; summary: string }> {
  const standalone = isStandaloneContext(params.tournament.id, params.match);
  const franchiseMap = new Map(params.franchises.map((f) => [f.id, f]));
  const outcome = evaluateSuperOverOutcome(params.superOver, franchiseMap, true);
  if (outcome.status === 'completed' && outcome.winnerFranchiseId) {
    await finalizeMatchAndStandings({
      ...params,
      superOverWinnerOverride: {
        winnerFranchiseId: outcome.winnerFranchiseId,
        resultSummary: outcome.summary,
        superOverNumber: params.superOver.superOverNumber,
      },
    });
  } else {
    const db = requireDb();
    const superOversBase = standalone
      ? `standaloneSuperOvers/${params.match.id}`
      : `superOvers/${params.tournament.id}/${params.match.id}`;
    await update(
      ref(db, `${superOversBase}/${params.superOver.superOverNumber}`),
      { status: outcome.status, summary: outcome.summary, updatedAt: Date.now() }
    );
  }
  return { status: outcome.status, summary: outcome.summary };
}

export async function toggleMatchScorecardLock(
  tournamentId: string,
  match: Match,
  lock: boolean,
  reason: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const standalone = isStandaloneContext(tournamentId, match);
  const matchBase = standalone
    ? `standaloneMatches/${match.id}`
    : `matches/${tournamentId}/${match.id}`;
  const updates: Record<string, unknown> = {
    [`${matchBase}/isScorecardLocked`]: lock,
    [`${matchBase}/lockedByUid`]: lock ? actor.uid : null,
    [`${matchBase}/lockedAt`]: lock ? now : null,
    [`${matchBase}/updatedAt`]: now,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: lock ? 'LOCK_SCORECARD' : 'UNLOCK_SCORECARD',
    entityType: standalone ? 'standalone_match' : 'match',
    entityId: match.id,
    reason,
    summary: `${lock ? 'Locked' : 'Unlocked'} official scorecard for Match #${match.matchNumber}`,
  });
  await update(ref(db), updates);
}

export async function applyAdminPointsNrrCorrection(
  tournamentId: string,
  row: PointsTableRow,
  patch: { points: number; netRunRate: number },
  reason: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  if (!reason.trim()) {
    throw new Error('A documented reason is required for administrative NRR/points corrections.');
  }
  const now = Date.now();
  const updates: Record<string, unknown> = {
    [`pointsTable/${tournamentId}/${row.franchiseId}/points`]: patch.points,
    [`pointsTable/${tournamentId}/${row.franchiseId}/netRunRate`]: patch.netRunRate,
    [`pointsTable/${tournamentId}/${row.franchiseId}/manualCorrectionNote`]: reason.trim(),
    [`pointsTable/${tournamentId}/${row.franchiseId}/correctedByUid`]: actor.uid,
    [`pointsTable/${tournamentId}/${row.franchiseId}/updatedAt`]: now,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'ADMIN_POINTS_NRR_CORRECTION',
    entityType: 'points_table',
    entityId: `${tournamentId}:${row.franchiseId}`,
    previousValueSummary: `points=${row.points}, nrr=${row.netRunRate}`,
    reason: reason.trim(),
    summary: `Adjusted standings for franchise ${row.franchiseId} -> pts=${patch.points}, NRR=${patch.netRunRate}`,
  });
  await update(ref(db), updates);
}

// ---------- Backup, Validated Restore & Archive ----------
export async function exportTournamentBackup(
  tournamentId: string,
  actor: UserProfile
): Promise<TournamentBackupPayload> {
  const db = requireDb();
  const [
    tournamentSnap,
    franchisesSnap,
    playersSnap,
    auctionSnap,
    purchasesSnap,
    retentionsSnap,
    squadsSnap,
    matchesSnap,
    pointsSnap,
    statsSnap,
  ] = await Promise.all([
    get(ref(db, `tournaments/${tournamentId}`)),
    get(ref(db, `franchises/${tournamentId}`)),
    get(ref(db, `players/${tournamentId}`)),
    get(ref(db, `auctions/${tournamentId}`)),
    get(ref(db, `purchases/${tournamentId}`)),
    get(ref(db, `retentions/${tournamentId}`)),
    get(ref(db, `squads/${tournamentId}`)),
    get(ref(db, `matches/${tournamentId}`)),
    get(ref(db, `pointsTable/${tournamentId}`)),
    get(ref(db, `playerStats/${tournamentId}`)),
  ]);

  const now = Date.now();
  const meta: BackupMeta = {
    tournamentId,
    lastExportAt: now,
    lastExportByEmail: actor.email,
    schemaVersion: '2.0.0',
  };

  const updates: Record<string, unknown> = {
    [`backupMeta/${tournamentId}/tournamentId`]: tournamentId,
    [`backupMeta/${tournamentId}/lastExportAt`]: now,
    [`backupMeta/${tournamentId}/lastExportByEmail`]: actor.email,
    [`backupMeta/${tournamentId}/schemaVersion`]: meta.schemaVersion,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'EXPORT_BACKUP',
    entityType: 'backup',
    entityId: tournamentId,
    summary: `Exported validated tournament JSON backup (v2.0.0)`,
  });
  await update(ref(db), updates);

  return {
    schemaVersion: '2.0.0',
    exportedAt: new Date(now).toISOString(),
    tournamentId,
    tournament: migrateTournamentRecord(tournamentSnap.val() as Tournament),
    franchises: franchisesSnap.val(),
    players: playersSnap.val(),
    auction: auctionSnap.val(),
    purchases: purchasesSnap.val(),
    retentions: retentionsSnap.val(),
    squads: squadsSnap.val(),
    matches: matchesSnap.val(),
    pointsTable: pointsSnap.val(),
    playerStats: statsSnap.val(),
  };
}

export async function restoreTournamentFromBackup(params: {
  rawPayload: unknown;
  conflictMode: 'skip_existing' | 'overwrite';
  actor: UserProfile;
}): Promise<BackupValidationReport> {
  const db = requireDb();
  const report = validateBackupPayload(params.rawPayload);
  if (!report.valid || !report.payload) {
    throw new Error(report.errors.join(' '));
  }

  const p = report.payload;
  const tId = p.tournament.id;
  const existingSnap = await get(ref(db, `tournaments/${tId}`));

  if (existingSnap.exists() && params.conflictMode === 'skip_existing') {
    throw new Error(
      `Tournament "${p.tournament.name}" (${tId}) already exists. Switch conflict mode to Overwrite to restore.`
    );
  }

  // Strip legacy memberUids from restored public franchise nodes
  const cleanFranchises: Record<string, Franchise> = {};
  for (const [fId, f] of Object.entries(p.franchises ?? {})) {
    const { memberUids: _ignored, ...rest } = f;
    void _ignored;
    cleanFranchises[fId] = rest;
  }

  const now = Date.now();
  const updates: Record<string, unknown> = {
    [`tournaments/${tId}`]: migrateTournamentRecord(p.tournament),
    [`franchises/${tId}`]: Object.keys(cleanFranchises).length > 0 ? cleanFranchises : null,
    [`players/${tId}`]: p.players,
    [`auctions/${tId}`]: p.auction,
    [`purchases/${tId}`]: p.purchases,
    [`retentions/${tId}`]: p.retentions,
    [`squads/${tId}`]: p.squads,
    [`matches/${tId}`]: p.matches,
    [`pointsTable/${tId}`]: p.pointsTable,
    [`playerStats/${tId}`]: p.playerStats,
    [`backupMeta/${tId}/tournamentId`]: tId,
    [`backupMeta/${tId}/lastRestoreAt`]: now,
    [`backupMeta/${tId}/lastRestoreByEmail`]: params.actor.email,
    [`backupMeta/${tId}/schemaVersion`]: p.schemaVersion,
  };

  addAtomicAuditLog(db, updates, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    action: 'RESTORE_BACKUP',
    entityType: 'backup',
    entityId: tId,
    summary: `Restored backup for ${p.tournament.name} (${report.counts.franchises} franchises, ${report.counts.players} players, ${report.counts.matches} matches)`,
  });

  await update(ref(db), updates);
  return report;
}

export async function archiveTournamentSnapshot(params: {
  tournament: Tournament;
  franchisesCount: number;
  playersCount: number;
  matchesCount: number;
  winnerFranchiseId?: string | null;
  actor: UserProfile;
}): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const archive: TournamentArchiveRecord = {
    tournamentId: params.tournament.id,
    archivedAt: now,
    archivedByUid: params.actor.uid,
    snapshotSummary: {
      franchises: params.franchisesCount,
      players: params.playersCount,
      matches: params.matchesCount,
      winnerFranchiseId: params.winnerFranchiseId ?? null,
    },
  };
  const updates: Record<string, unknown> = {
    [`tournamentArchives/${params.tournament.id}`]: archive,
    [`tournaments/${params.tournament.id}/status`]: 'archived',
    [`tournaments/${params.tournament.id}/updatedAt`]: now,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    action: 'ARCHIVE_TOURNAMENT',
    entityType: 'archive',
    entityId: params.tournament.id,
    summary: `Archived tournament ${params.tournament.name}`,
  });
  await update(ref(db), updates);
}

export async function deleteTournamentSafely(
  tournamentId: string,
  tournamentName: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  if (actor.role !== 'admin' || actor.status !== 'active') {
    throw new Error('Only active Admin accounts can delete tournaments.');
  }

  const updates: Record<string, unknown> = {
    [`tournaments/${tournamentId}`]: null,
    [`franchises/${tournamentId}`]: null,
    [`franchiseMembers/${tournamentId}`]: null,
    [`tournamentOfficials/${tournamentId}`]: null,
    [`players/${tournamentId}`]: null,
    [`playerContacts/${tournamentId}`]: null,
    [`auctions/${tournamentId}`]: null,
    [`auctionRounds/${tournamentId}`]: null,
    [`draftOrders/${tournamentId}`]: null,
    [`bids/${tournamentId}`]: null,
    [`purchases/${tournamentId}`]: null,
    [`retentions/${tournamentId}`]: null,
    [`squads/${tournamentId}`]: null,
    [`matches/${tournamentId}`]: null,
    [`innings/${tournamentId}`]: null,
    [`ballEvents/${tournamentId}`]: null,
    [`scorecards/${tournamentId}`]: null,
    [`partnerships/${tournamentId}`]: null,
    [`fallOfWickets/${tournamentId}`]: null,
    [`superOvers/${tournamentId}`]: null,
    [`pointsTable/${tournamentId}`]: null,
    [`playerStats/${tournamentId}`]: null,
    [`announcements/${tournamentId}`]: null,
    [`backupMeta/${tournamentId}`]: null,
    [`tournamentArchives/${tournamentId}`]: null,
  };

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DELETE_TOURNAMENT',
    entityType: 'tournament',
    entityId: tournamentId,
    summary: `Permanently deleted tournament "${tournamentName}" and all associated data subtrees.`,
  });

  await update(ref(db), updates);
}

export function subscribeIndependentTeams(
  onData: (teams: IndependentTeam[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeCollection<IndependentTeam>('independentTeams', onData, onError);
}

export function subscribeStandaloneMatches(
  onData: (matches: Match[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  return subscribeCollection<Match>('standaloneMatches', onData, onError);
}

export function subscribePublishedStandaloneMatches(
  isAdminOrScorer: boolean,
  onData: (matches: Match[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const db = getActiveDbHandle();
  if (!db) {
    onData([]);
    return () => {};
  }
  const targetRef = isAdminOrScorer
    ? ref(db, 'standaloneMatches')
    : query(ref(db, 'standaloneMatches'), orderByChild('isPublished'), equalTo(true));

  return onValue(
    targetRef,
    (snapshot) => {
      const val = snapshot.val() as Record<string, Match> | null;
      onData(recordMapToArray(val));
    },
    (error) => {
      onError?.(error);
    }
  );
}

export async function createIndependentTeam(
  teamId: string,
  team: IndependentTeam,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`independentTeams/${teamId}`]: team,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'CREATE_INDEPENDENT_TEAM',
    entityType: 'independent_team',
    entityId: teamId,
    summary: `Created independent team ${team.name} (${team.shortCode})`,
  });
  await update(ref(db), updates);
}

export async function deleteIndependentTeam(
  teamId: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`independentTeams/${teamId}`]: null,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DELETE_INDEPENDENT_TEAM',
    entityType: 'independent_team',
    entityId: teamId,
    summary: `Deleted independent team ${teamId}`,
  });
  await update(ref(db), updates);
}

export async function addPlayerToIndependentTeam(
  teamId: string,
  player: IndependentTeamPlayer,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const updates: Record<string, unknown> = {
    [`independentTeams/${teamId}/players/${player.id}`]: player,
    [`independentTeams/${teamId}/updatedAt`]: now,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'ADD_INDEPENDENT_TEAM_PLAYER',
    entityType: 'independent_team',
    entityId: teamId,
    summary: `Added player ${player.fullName} to independent team ${teamId}`,
  });
  await update(ref(db), updates);
}

export async function removePlayerFromIndependentTeam(
  teamId: string,
  playerId: string,
  playerName: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const updates: Record<string, unknown> = {
    [`independentTeams/${teamId}/players/${playerId}`]: null,
    [`independentTeams/${teamId}/updatedAt`]: now,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'REMOVE_INDEPENDENT_TEAM_PLAYER',
    entityType: 'independent_team',
    entityId: teamId,
    summary: `Removed player ${playerName} from independent team ${teamId}`,
  });
  await update(ref(db), updates);
}

export async function updateIndependentTeamPlayersBatch(
  teamId: string,
  playersMap: Record<string, IndependentTeamPlayer>,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const updates: Record<string, unknown> = {
    [`independentTeams/${teamId}/players`]: playersMap,
    [`independentTeams/${teamId}/updatedAt`]: now,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'UPDATE_INDEPENDENT_TEAM_ROSTER',
    entityType: 'independent_team',
    entityId: teamId,
    summary: `Updated independent team roster (${Object.keys(playersMap).length} players)`,
  });
  await update(ref(db), updates);
}

export async function createStandaloneMatch(
  matchId: string,
  match: Match,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`standaloneMatches/${matchId}`]: match,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'CREATE_STANDALONE_MATCH',
    entityType: 'standalone_match',
    entityId: matchId,
    summary: `Created standalone match #${match.matchNumber} (${match.matchType ?? 'friendly'})`,
  });
  await update(ref(db), updates);
}

export async function deleteStandaloneMatch(
  matchId: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const updates: Record<string, unknown> = {
    [`standaloneMatches/${matchId}`]: null,
    [`standaloneInnings/${matchId}`]: null,
    [`standaloneBallEvents/${matchId}`]: null,
    [`standaloneScorecards/${matchId}`]: null,
    [`standaloneSuperOvers/${matchId}`]: null,
  };
  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DELETE_STANDALONE_MATCH',
    entityType: 'standalone_match',
    entityId: matchId,
    summary: `Deleted standalone match ${matchId} and associated scorecards`,
  });
  await update(ref(db), updates);
}

export async function assignPlayerDirectlyToSquad(
  tournamentId: string,
  franchiseId: string,
  player: Player,
  franchise: Franchise,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const purRef = push(ref(db, `purchases/${tournamentId}`));
  const purId = purRef.key!;

  const updates: Record<string, unknown> = {
    [`players/${tournamentId}/${player.id}/auctionStatus`]: 'sold',
    [`players/${tournamentId}/${player.id}/soldToFranchiseId`]: franchiseId,
    [`players/${tournamentId}/${player.id}/soldPrice`]: player.basePrice ?? 0,
    [`players/${tournamentId}/${player.id}/updatedAt`]: now,
    [`squads/${tournamentId}/${franchiseId}/${player.id}`]: {
      playerId: player.id,
      franchiseId,
      tournamentId,
      acquiredPrice: player.basePrice ?? 0,
      acquisitionType: 'direct',
      acquiredAt: now,
    } satisfies SquadEntry,
    [`purchases/${tournamentId}/${purId}`]: {
      id: purId,
      tournamentId,
      playerId: player.id,
      playerName: player.fullName,
      franchiseId,
      price: player.basePrice ?? 0,
      acquisitionType: 'direct',
      roundNumber: 1,
      status: 'active',
      recordedByUid: actor.uid,
      timestamp: now,
    } satisfies PurchaseRecord,
  };

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DIRECT_SQUAD_ASSIGNMENT',
    entityType: 'squad',
    entityId: player.id,
    summary: `Directly assigned ${player.fullName} to ${franchise.name} (${franchise.shortCode})`,
  });

  await update(ref(db), updates);
}

export async function removePlayerFromSquad(
  tournamentId: string,
  franchiseId: string,
  playerId: string,
  actor: UserProfile
): Promise<void> {
  const db = requireDb();
  const now = Date.now();
  const updates: Record<string, unknown> = {
    [`players/${tournamentId}/${playerId}/auctionStatus`]: 'unsold',
    [`players/${tournamentId}/${playerId}/soldToFranchiseId`]: null,
    [`players/${tournamentId}/${playerId}/soldPrice`]: null,
    [`players/${tournamentId}/${playerId}/updatedAt`]: now,
    [`squads/${tournamentId}/${franchiseId}/${playerId}`]: null,
  };

  addAtomicAuditLog(db, updates, {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'REMOVE_FROM_SQUAD',
    entityType: 'squad',
    entityId: playerId,
    summary: `Removed player ${playerId} from squad of franchise ${franchiseId}`,
  });

  await update(ref(db), updates);
}

export type {
  AuctionSession,
  Match,
  PointsTableRow,
  SquadEntry,
};

