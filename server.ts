/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import type {
  AccessRequest,
  FranchiseMember,
  ScorerTier,
  TournamentOfficial,
  UserProfile,
  UserRole,
} from './src/types/pitchpro.ts';

interface StoredAuthRecord {
  uid: string;
  email: string;
  displayName: string;
  salt: string | null;
  passwordHash: string | null;
  setupTokenHash: string | null;
  setupTokenExpiresAt: number | null;
  createdAt: number;
  updatedAt: number;
}

interface AuthStoreFile {
  usersByUid: Record<string, StoredAuthRecord>;
  uidByEmail: Record<string, string>;
}

interface SessionPayload {
  uid: string;
  iat: number;
  exp: number;
}

const PORT = Number(process.env.PORT || 3000);
const SESSION_COOKIE_NAME = 'pitchpro_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SETUP_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const DATA_DIR = path.resolve(process.cwd(), '.pitchpro-data');
const RTDB_FILE = path.join(DATA_DIR, 'rtdb.json');
const AUTH_FILE = path.join(DATA_DIR, 'auth.json');

const ALLOWED_RTDB_ROOTS = new Set([
  'seasons',
  'tournaments',
  'announcements',
  'franchises',
  'franchiseMembers',
  'tournamentOfficials',
  'players',
  'playerContacts',
  'accessRequests',
  'users',
  'auctions',
  'bids',
  'draftOrders',
  'retentions',
  'purchases',
  'squads',
  'auctionRounds',
  'matches',
  'innings',
  'ballEvents',
  'superOvers',
  'scorecards',
  'pointsTable',
  'playerStats',
  'overallPlayerStats',
  'announcements',
  'partnerships',
  'fallOfWickets',
  'tournamentOfficials',
  'franchiseMembers',
  'backupMeta',
  'tournamentArchives',
  'independentTeams',
  'standaloneMatches',
  'standaloneInnings',
  'standaloneBallEvents',
  'standaloneScorecards',
  'standaloneSuperOvers',
  'archives',
  'auditLogs',
]);

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype', '.', '..']);

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function atomicWriteJson(filePath: string, payload: unknown): void {
  ensureDataDir();
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function loadRtdb(): { tree: Record<string, unknown>; rev: number } {
  ensureDataDir();
  if (!fs.existsSync(RTDB_FILE)) {
    return { tree: {}, rev: 1 };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(RTDB_FILE, 'utf8')) as {
      tree?: Record<string, unknown>;
      rev?: number;
    };
    return {
      tree: raw && typeof raw.tree === 'object' && raw.tree !== null ? raw.tree : {},
      rev: typeof raw.rev === 'number' ? raw.rev : 1,
    };
  } catch {
    return { tree: {}, rev: 1 };
  }
}

function loadAuthStore(): AuthStoreFile {
  ensureDataDir();
  if (!fs.existsSync(AUTH_FILE)) {
    return { usersByUid: {}, uidByEmail: {} };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8')) as Partial<AuthStoreFile>;
    return {
      usersByUid: raw.usersByUid && typeof raw.usersByUid === 'object' ? raw.usersByUid : {},
      uidByEmail: raw.uidByEmail && typeof raw.uidByEmail === 'object' ? raw.uidByEmail : {},
    };
  } catch {
    return { usersByUid: {}, uidByEmail: {} };
  }
}

let rtdbState = loadRtdb();
let authStore = loadAuthStore();
const sseClients = new Set<Response>();

function saveRtdb(changedPaths: string[]): void {
  rtdbState.rev += 1;
  atomicWriteJson(RTDB_FILE, rtdbState);
  const eventPayload = JSON.stringify({
    type: 'mutation',
    rev: rtdbState.rev,
    paths: changedPaths,
    ts: Date.now(),
  });
  for (const client of sseClients) {
    try {
      client.write(`data: ${eventPayload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

function saveAuthStore(): void {
  atomicWriteJson(AUTH_FILE, authStore);
}

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password: string, salt: string | null, expectedHash: string | null): boolean {
  if (!salt || !expectedHash) return false;
  try {
    const candidate = crypto.scryptSync(password, salt, 64);
    const stored = Buffer.from(expectedHash, 'hex');
    if (candidate.length !== stored.length) return false;
    return crypto.timingSafeEqual(candidate, stored);
  } catch {
    return false;
  }
}

function hashOneTimeToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function signSessionToken(uid: string): string {
  const payload: SessionPayload = {
    uid,
    iat: Date.now(),
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  try {
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!decoded || typeof decoded.uid !== 'string' || typeof decoded.exp !== 'number') {
      return null;
    }
    if (Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const pair of header.split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = decodeURIComponent(pair.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (typeof req.headers.origin === 'string' && req.headers.origin.startsWith('https://'));

  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (typeof req.headers.origin === 'string' && req.headers.origin.startsWith('https://'));
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function isSameOriginMutationAllowed(req: Request): boolean {
  const hasBearer =
    typeof req.headers.authorization === 'string' &&
    req.headers.authorization.startsWith('Bearer ');
  if (hasBearer) return true;
  if (req.headers['x-requested-with'] === 'PitchPro-Client') return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (!host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

function getAuthenticatedSession(req: Request): {
  uid: string;
  token: string;
  profile: UserProfile;
} | null {
  let token: string | null = null;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    const cookies = parseCookies(req);
    token = cookies[SESSION_COOKIE_NAME] ?? null;
  }
  const verified = verifySessionToken(token);
  if (!verified || !token) return null;

  const usersNode = (rtdbState.tree.users as Record<string, UserProfile> | undefined) ?? {};
  const profile = usersNode[verified.uid];
  if (!profile) return null;
  return { uid: verified.uid, token, profile };
}

function parseSafeSegments(rawPath: string): string[] | null {
  const clean = rawPath.replace(/^\/+|\/+$/g, '');
  if (!clean) return [];
  const parts = clean.split('/').filter(Boolean);
  for (const seg of parts) {
    if (FORBIDDEN_SEGMENTS.has(seg)) return null;
  }
  if (parts.length > 0 && !ALLOWED_RTDB_ROOTS.has(parts[0])) {
    return null;
  }
  return parts;
}

function getValueAtPath(root: Record<string, unknown>, segments: string[]): unknown {
  let cur: unknown = root;
  for (const seg of segments) {
    if (!cur || typeof cur !== 'object') return null;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur === undefined ? null : structuredClone(cur);
}

function setValueAtPath(
  root: Record<string, unknown>,
  segments: string[],
  val: unknown
): void {
  if (segments.length === 0) return;
  let cur: Record<string, unknown> = root;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    const next = cur[seg];
    if (!next || typeof next !== 'object' || Array.isArray(next)) {
      cur[seg] = {};
    }
    cur = cur[seg] as Record<string, unknown>;
  }
  const leaf = segments[segments.length - 1];
  if (val === null || val === undefined) {
    delete cur[leaf];
  } else {
    cur[leaf] = structuredClone(val);
  }
}

function hasAnyAdminAccount(): boolean {
  const usersNode = (rtdbState.tree.users as Record<string, UserProfile> | undefined) ?? {};
  return Object.values(usersNode).some((u) => u && u.role === 'admin' && u.status === 'active');
}

function appendServerAuditLog(entry: {
  actorUid: string;
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): void {
  const id = `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  setValueAtPath(rtdbState.tree, ['auditLogs', id], {
    ...entry,
    id,
    timestamp: Date.now(),
  });
}

function canReadPath(
  segments: string[],
  caller: UserProfile | null
): { allowed: boolean; filter?: (data: unknown) => unknown } {
  if (segments.length === 0) {
    return { allowed: Boolean(caller && caller.role === 'admin' && caller.status === 'active') };
  }
  const root = segments[0];
  const isActiveAdmin = Boolean(caller && caller.role === 'admin' && caller.status === 'active');

  if (root === 'playerContacts' || root === 'auditLogs') {
    return { allowed: isActiveAdmin };
  }

  if (root === 'users') {
    if (isActiveAdmin) return { allowed: true };
    if (caller && segments.length >= 2 && segments[1] === caller.uid) {
      return { allowed: true };
    }
    return { allowed: false };
  }

  if (root === 'accessRequests') {
    if (isActiveAdmin) return { allowed: true };
    if (!caller) return { allowed: false };
    return {
      allowed: true,
      filter: (data: unknown) => {
        if (segments.length >= 2) {
          const item = data as AccessRequest | null;
          return item && item.uid === caller.uid ? item : null;
        }
        const map = (data as Record<string, AccessRequest> | null) ?? {};
        const filtered: Record<string, AccessRequest> = {};
        for (const [k, v] of Object.entries(map)) {
          if (v && v.uid === caller.uid) filtered[k] = v;
        }
        return filtered;
      },
    };
  }

  if (root === 'tournaments') {
    const isOfficial = Boolean(
      caller && caller.status === 'active' && caller.role !== 'public_viewer'
    );
    if (isOfficial) return { allowed: true };
    return {
      allowed: true,
      filter: (data: unknown) => {
        if (segments.length >= 2) {
          const t = data as { isPublished?: boolean } | null;
          return t && t.isPublished ? t : null;
        }
        const map = (data as Record<string, { isPublished?: boolean }> | null) ?? {};
        const filtered: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(map)) {
          if (v && v.isPublished) filtered[k] = v;
        }
        return filtered;
      },
    };
  }

  if (root === 'backupMeta' || root === 'tournamentArchives') {
    return { allowed: isActiveAdmin };
  }

  if (root === 'standaloneMatches') {
    const isStaff = Boolean(
      caller && caller.status === 'active' && (caller.role === 'admin' || caller.role === 'scorer')
    );
    if (isStaff) return { allowed: true };
    return {
      allowed: true,
      filter: (data: unknown) => {
        if (segments.length >= 2) {
          const m = data as { isPublished?: boolean } | null;
          return m && m.isPublished ? m : null;
        }
        const map = (data as Record<string, { isPublished?: boolean }> | null) ?? {};
        const filtered: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(map)) {
          if (v && v.isPublished) filtered[k] = v;
        }
        return filtered;
      },
    };
  }

  if (
    root === 'standaloneInnings' ||
    root === 'standaloneBallEvents' ||
    root === 'standaloneScorecards' ||
    root === 'standaloneSuperOvers'
  ) {
    const isStaff = Boolean(
      caller && caller.status === 'active' && (caller.role === 'admin' || caller.role === 'scorer')
    );
    if (isStaff) return { allowed: true };
    if (segments.length >= 2) {
      const m = getValueAtPath(rtdbState.tree, ['standaloneMatches', segments[1]]) as {
        isPublished?: boolean;
      } | null;
      return { allowed: Boolean(m && m.isPublished) };
    }
    return {
      allowed: true,
      filter: (data: unknown) => {
        const allMatches =
          (getValueAtPath(rtdbState.tree, ['standaloneMatches']) as Record<
            string,
            { isPublished?: boolean }
          > | null) ?? {};
        const map = (data as Record<string, unknown> | null) ?? {};
        const filtered: Record<string, unknown> = {};
        for (const [mId, payload] of Object.entries(map)) {
          if (allMatches[mId]?.isPublished) filtered[mId] = payload;
        }
        return filtered;
      },
    };
  }

  if (root === 'franchiseMembers' || root === 'tournamentOfficials') {
    return {
      allowed: Boolean(caller && caller.status === 'active'),
    };
  }

  return { allowed: true };
}

function canWriteSegments(
  segments: string[],
  val: unknown,
  caller: UserProfile | null
): { allowed: boolean; reason?: string } {
  if (!caller || caller.status !== 'active') {
    return { allowed: false, reason: 'Active authenticated account is required.' };
  }
  if (segments.length === 0) {
    return { allowed: false, reason: 'Root overwrite is prohibited.' };
  }

  const root = segments[0];
  const role = caller.role;
  const isAdmin = role === 'admin';
  if (isAdmin) return { allowed: true };

  if (root === 'auditLogs') {
    if (role === 'auctioneer' || role === 'scorer' || role === 'franchise_owner') {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Only tournament officials can append audit entries.' };
  }

  if (root === 'users') {
    if (
      segments.length >= 3 &&
      segments[1] === caller.uid &&
      (segments[2] === 'lastLoginAt' || segments[2] === 'preferredLanguage')
    ) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Only Admin can alter user roles or account status.' };
  }

  if (root === 'accessRequests') {
    if (segments.length === 2 && val && typeof val === 'object') {
      const reqItem = val as Partial<AccessRequest>;
      if (reqItem.uid === caller.uid && reqItem.status === 'pending') {
        return { allowed: true };
      }
    }
    return { allowed: false, reason: 'Only Admin can approve or reject access requests.' };
  }

  if (
    root === 'auctions' ||
    root === 'bids' ||
    root === 'purchases' ||
    root === 'squads' ||
    root === 'auctionRounds' ||
    root === 'draftOrders' ||
    root === 'retentions'
  ) {
    if (role === 'auctioneer') return { allowed: true };
    if (
      role === 'franchise_owner' &&
      (root === 'auctions' ||
        root === 'bids' ||
        root === 'draftOrders' ||
        root === 'purchases' ||
        root === 'squads')
    ) {
      if (root === 'squads') {
        const tId = segments[1];
        const fId = segments[2];
        const isMember = Boolean(
          getValueAtPath(rtdbState.tree, ['franchiseMembers', tId, fId, caller.uid])
        );
        if (caller.franchiseId !== fId && !isMember) {
          return { allowed: false, reason: 'Cannot modify another franchise squad.' };
        }
      }
      return { allowed: true };
    }
    return { allowed: false, reason: 'Auction mutations require Admin, Auctioneer, or Franchise Owner.' };
  }

  if (root === 'franchises') {
    if (
      (role === 'auctioneer' || role === 'franchise_owner') &&
      segments.length >= 4 &&
      segments[3] === 'purseRemaining'
    ) {
      if (role === 'franchise_owner') {
        const tId = segments[1];
        const fId = segments[2];
        const isMember = Boolean(
          getValueAtPath(rtdbState.tree, ['franchiseMembers', tId, fId, caller.uid])
        );
        if (caller.franchiseId !== fId && !isMember) {
          return { allowed: false, reason: 'Cannot modify another franchise purse.' };
        }
      }
      return { allowed: true };
    }
    return { allowed: false, reason: 'Only Admin can create or edit franchises.' };
  }

  if (root === 'players') {
    if (role === 'auctioneer' || role === 'franchise_owner') {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Only Admin can manage the player registration pool.' };
  }

  if (
    root === 'matches' ||
    root === 'innings' ||
    root === 'ballEvents' ||
    root === 'superOvers' ||
    root === 'scorecards' ||
    root === 'pointsTable' ||
    root === 'playerStats'
  ) {
    if (role === 'scorer') return { allowed: true };
    return { allowed: false, reason: 'Scoring and match state require an active Scorer or Admin.' };
  }

  if (root === 'independentTeams') {
    if (role === 'scorer' && caller.scorerTier === 'chief_scorer' && val !== null) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Only Admin or Chief Scorer can create/edit independent teams.',
    };
  }

  if (root === 'standaloneMatches') {
    if (role === 'scorer' && caller.scorerTier === 'chief_scorer' && val !== null) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Only Admin or Chief Scorer can manage standalone matches.',
    };
  }

  if (
    root === 'standaloneInnings' ||
    root === 'standaloneBallEvents' ||
    root === 'standaloneScorecards' ||
    root === 'standaloneSuperOvers'
  ) {
    if (role === 'scorer') return { allowed: true };
    return {
      allowed: false,
      reason: 'Standalone scoring requires an active Scorer or Admin.',
    };
  }

  if (root === 'overallPlayerStats') {
    if (role === 'scorer' && caller.scorerTier === 'chief_scorer') {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Only Admin or Chief Scorer can update overall stats.' };
  }

  return { allowed: false, reason: `Admin authorization is required to modify /${root}.` };
}

function getCallerAccessRequests(uid: string): AccessRequest[] {
  const reqNode = (rtdbState.tree.accessRequests as Record<string, AccessRequest> | undefined) ?? {};
  return Object.values(reqNode)
    .filter((r) => r && r.uid === uid)
    .sort((a, b) => b.createdAt - a.createdAt);
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '5mb' }));

  // ---------- Auth Status & Session ----------
  app.get('/api/auth/status', (_req, res) => {
    res.json({
      hasAdmin: hasAnyAdminAccount(),
      mode: 'built_in_server',
    });
  });

  app.get('/api/auth/session', (req, res) => {
    const sess = getAuthenticatedSession(req);
    if (!sess) {
      res.json({
        authenticated: false,
        user: null,
        profile: null,
        sessionToken: null,
        myRequests: [],
        hasAdmin: hasAnyAdminAccount(),
      });
      return;
    }
    res.json({
      authenticated: true,
      user: {
        uid: sess.profile.uid,
        email: sess.profile.email,
        displayName: sess.profile.displayName,
        emailVerified: true,
        providerData: [{ providerId: 'password' }],
      },
      profile: sess.profile,
      sessionToken: sess.token,
      myRequests: getCallerAccessRequests(sess.uid),
      hasAdmin: hasAnyAdminAccount(),
    });
  });

  // One-time first-run Admin bootstrap (permanently locks once an active Admin exists)
  app.post('/api/auth/bootstrap-admin', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    if (hasAnyAdminAccount()) {
      res.status(403).json({
        error: 'An Admin account is already initialized. Sign in with your Admin credentials.',
      });
      return;
    }

    const body = req.body as {
      displayName?: string;
      email?: string;
      password?: string;
    };
    const cleanName = String(body.displayName ?? '').trim();
    const cleanEmail = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');

    if (!cleanName || !cleanEmail || !cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Valid display name and email address are required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (authStore.uidByEmail[cleanEmail]) {
      res.status(409).json({ error: 'An account already exists with this email address.' });
      return;
    }

    const uid = `admin_${crypto.randomBytes(8).toString('hex')}`;
    const now = Date.now();
    const { salt, hash } = hashPassword(password);

    authStore.usersByUid[uid] = {
      uid,
      email: cleanEmail,
      displayName: cleanName,
      salt,
      passwordHash: hash,
      setupTokenHash: null,
      setupTokenExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    };
    authStore.uidByEmail[cleanEmail] = uid;
    saveAuthStore();

    const adminProfile: UserProfile = {
      uid,
      email: cleanEmail,
      displayName: cleanName,
      role: 'admin',
      status: 'active',
      franchiseId: null,
      scorerTier: null,
      preferredLanguage: 'en',
      createdAt: now,
      updatedAt: now,
    };
    setValueAtPath(rtdbState.tree, ['users', uid], adminProfile);
    appendServerAuditLog({
      actorUid: uid,
      actorEmail: cleanEmail,
      actorRole: 'admin',
      action: 'BOOTSTRAP_FIRST_ADMIN',
      entityType: 'user_role',
      entityId: uid,
      summary: `Initialized primary Admin account (${cleanEmail})`,
    });
    saveRtdb([`users/${uid}`, 'auditLogs']);

    const token = signSessionToken(uid);
    setSessionCookie(req, res, token);
    res.json({
      user: {
        uid,
        email: cleanEmail,
        displayName: cleanName,
        emailVerified: true,
        providerData: [{ providerId: 'password' }],
      },
      profile: adminProfile,
      sessionToken: token,
      myRequests: [],
    });
  });

  app.post('/api/auth/login', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    const body = req.body as { email?: string; password?: string };
    const cleanEmail = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');

    const uid = authStore.uidByEmail[cleanEmail];
    const cred = uid ? authStore.usersByUid[uid] : undefined;
    if (!cred || !verifyPassword(password, cred.salt, cred.passwordHash)) {
      res.status(401).json({
        error: 'Invalid email or password. Double-check your credentials.',
      });
      return;
    }

    const usersNode = (rtdbState.tree.users as Record<string, UserProfile> | undefined) ?? {};
    let profile = usersNode[uid];
    const now = Date.now();
    if (!profile) {
      profile = {
        uid,
        email: cleanEmail,
        displayName: cred.displayName,
        role: 'public_viewer',
        status: 'active',
        franchiseId: null,
        scorerTier: null,
        preferredLanguage: 'en',
        createdAt: cred.createdAt,
        updatedAt: now,
      };
    } else {
      profile = { ...profile, updatedAt: now };
    }
    setValueAtPath(rtdbState.tree, ['users', uid], profile);
    saveRtdb([`users/${uid}`]);

    const token = signSessionToken(uid);
    setSessionCookie(req, res, token);
    res.json({
      user: {
        uid,
        email: profile.email,
        displayName: profile.displayName,
        emailVerified: true,
        providerData: [{ providerId: 'password' }],
      },
      profile,
      sessionToken: token,
      myRequests: getCallerAccessRequests(uid),
    });
  });

  app.post('/api/auth/register', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    const body = req.body as {
      email?: string;
      password?: string;
      displayName?: string;
      requestedRole?: Exclude<UserRole, 'admin' | 'public_viewer'>;
      requestedTournamentId?: string | null;
      requestedFranchiseId?: string | null;
      requestedFranchiseName?: string | null;
      requestedScorerTier?: ScorerTier | null;
      notes?: string;
    };

    const cleanName = String(body.displayName ?? '').trim();
    const cleanEmail = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');

    if (!cleanName || !cleanEmail || !cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Valid full name and email address are required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (authStore.uidByEmail[cleanEmail]) {
      res.status(409).json({
        error: 'An account already exists with this email. Sign in instead.',
      });
      return;
    }

    const uid = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const now = Date.now();
    const { salt, hash } = hashPassword(password);

    authStore.usersByUid[uid] = {
      uid,
      email: cleanEmail,
      displayName: cleanName,
      salt,
      passwordHash: hash,
      setupTokenHash: null,
      setupTokenExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    };
    authStore.uidByEmail[cleanEmail] = uid;
    saveAuthStore();

    // Newly self-registered users ALWAYS start as public_viewer until Admin approves
    const baseProfile: UserProfile = {
      uid,
      email: cleanEmail,
      displayName: cleanName,
      role: 'public_viewer',
      status: 'active',
      franchiseId: null,
      scorerTier: null,
      preferredLanguage: 'en',
      createdAt: now,
      updatedAt: now,
    };
    setValueAtPath(rtdbState.tree, ['users', uid], baseProfile);

    const changed = [`users/${uid}`];
    const allowedRequestedRoles = new Set(['franchise_owner', 'auctioneer', 'scorer']);
    if (body.requestedRole && allowedRequestedRoles.has(body.requestedRole)) {
      const reqId = `req_${now}_${crypto.randomBytes(4).toString('hex')}`;
      const accessReq: AccessRequest = {
        id: reqId,
        uid,
        email: cleanEmail,
        displayName: cleanName,
        requestedRole: body.requestedRole,
        requestedTournamentId: body.requestedTournamentId ?? null,
        requestedFranchiseId: body.requestedFranchiseId ?? null,
        requestedFranchiseName: body.requestedFranchiseName ?? null,
        requestedScorerTier:
          body.requestedRole === 'scorer' ? (body.requestedScorerTier ?? 'scorer') : null,
        notes: String(body.notes ?? ''),
        status: 'pending',
        createdAt: now,
      };
      setValueAtPath(rtdbState.tree, ['accessRequests', reqId], accessReq);
      changed.push(`accessRequests/${reqId}`);
    }
    saveRtdb(changed);

    const token = signSessionToken(uid);
    setSessionCookie(req, res, token);
    res.json({
      user: {
        uid,
        email: cleanEmail,
        displayName: cleanName,
        emailVerified: true,
        providerData: [{ providerId: 'password' }],
      },
      profile: baseProfile,
      sessionToken: token,
      myRequests: getCallerAccessRequests(uid),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    const sess = getAuthenticatedSession(req);
    if (!sess) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = req.body as { currentPassword?: string; newPassword?: string };
    const currentPassword = String(body.currentPassword ?? '');
    const newPassword = String(body.newPassword ?? '');
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }
    const cred = authStore.usersByUid[sess.uid];
    if (!cred || !verifyPassword(currentPassword, cred.salt, cred.passwordHash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    const { salt, hash } = hashPassword(newPassword);
    cred.salt = salt;
    cred.passwordHash = hash;
    cred.updatedAt = Date.now();
    saveAuthStore();
    res.json({ ok: true });
  });

  app.post('/api/auth/admin-create-user', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    const sess = getAuthenticatedSession(req);
    if (!sess || sess.profile.role !== 'admin' || sess.profile.status !== 'active') {
      res.status(403).json({ error: 'Active Admin privilege is required to invite accounts.' });
      return;
    }
    const body = req.body as {
      email?: string;
      displayName?: string;
      role?: Exclude<UserRole, 'admin'>;
      scorerTier?: ScorerTier | null;
      franchiseId?: string | null;
      tournamentId?: string | null;
    };
    const cleanEmail = String(body.email ?? '').trim().toLowerCase();
    const cleanName = String(body.displayName ?? '').trim();
    const targetRole = body.role ?? 'public_viewer';
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanName) {
      res.status(400).json({ error: 'Display name and valid email address are required.' });
      return;
    }
    if ((targetRole as string) === 'admin') {
      res.status(403).json({ error: 'Invite flow cannot create Admin role directly.' });
      return;
    }
    if (authStore.uidByEmail[cleanEmail]) {
      res.status(409).json({ error: 'An account already exists with this email address.' });
      return;
    }

    const uid = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const rawSetupToken = crypto.randomBytes(24).toString('base64url');
    const now = Date.now();
    authStore.usersByUid[uid] = {
      uid,
      email: cleanEmail,
      displayName: cleanName,
      salt: null,
      passwordHash: null,
      setupTokenHash: hashOneTimeToken(rawSetupToken),
      setupTokenExpiresAt: now + SETUP_TOKEN_TTL_MS,
      createdAt: now,
      updatedAt: now,
    };
    authStore.uidByEmail[cleanEmail] = uid;
    saveAuthStore();

    const newProfile: UserProfile = {
      uid,
      email: cleanEmail,
      displayName: cleanName,
      role: targetRole,
      status: 'active',
      franchiseId: targetRole === 'franchise_owner' ? (body.franchiseId ?? null) : null,
      scorerTier: targetRole === 'scorer' ? (body.scorerTier ?? 'scorer') : null,
      assignedTournamentIds:
        body.tournamentId && (targetRole === 'auctioneer' || targetRole === 'scorer')
          ? { [body.tournamentId]: true }
          : undefined,
      preferredLanguage: 'en',
      invitedBy: sess.uid,
      createdAt: now,
      updatedAt: now,
    };

    const changed = [`users/${uid}`, 'auditLogs'];
    setValueAtPath(rtdbState.tree, ['users', uid], newProfile);

    if (body.tournamentId && targetRole === 'franchise_owner' && body.franchiseId) {
      const member: FranchiseMember = {
        uid,
        email: cleanEmail,
        displayName: cleanName,
        assignedAt: now,
        assignedBy: sess.uid,
      };
      setValueAtPath(
        rtdbState.tree,
        ['franchiseMembers', body.tournamentId, body.franchiseId, uid],
        member
      );
      changed.push(`franchiseMembers/${body.tournamentId}/${body.franchiseId}/${uid}`);
    }

    if (body.tournamentId && (targetRole === 'auctioneer' || targetRole === 'scorer')) {
      const official: TournamentOfficial = {
        uid,
        email: cleanEmail,
        displayName: cleanName,
        role: targetRole,
        scorerTier: targetRole === 'scorer' ? (body.scorerTier ?? 'scorer') : null,
        assignedAt: now,
        assignedBy: sess.uid,
      };
      setValueAtPath(
        rtdbState.tree,
        ['tournamentOfficials', body.tournamentId, uid],
        official
      );
      changed.push(`tournamentOfficials/${body.tournamentId}/${uid}`);
    }

    appendServerAuditLog({
      actorUid: sess.uid,
      actorEmail: sess.profile.email,
      actorRole: sess.profile.role,
      action: 'ADMIN_INVITE_ACCOUNT',
      entityType: 'user_role',
      entityId: uid,
      summary: `Created invited account for ${cleanEmail} as ${targetRole}`,
    });
    saveRtdb(changed);

    res.json({ profile: newProfile, setupToken: rawSetupToken });
  });

  app.post('/api/auth/admin-reset-token', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    const sess = getAuthenticatedSession(req);
    if (!sess || sess.profile.role !== 'admin' || sess.profile.status !== 'active') {
      res.status(403).json({ error: 'Active Admin privilege is required.' });
      return;
    }
    const body = req.body as { email?: string };
    const cleanEmail = String(body.email ?? '').trim().toLowerCase();
    const uid = authStore.uidByEmail[cleanEmail];
    const cred = uid ? authStore.usersByUid[uid] : undefined;
    if (!cred) {
      res.status(404).json({ error: 'Account not found for that email address.' });
      return;
    }
    const rawSetupToken = crypto.randomBytes(24).toString('base64url');
    cred.setupTokenHash = hashOneTimeToken(rawSetupToken);
    cred.setupTokenExpiresAt = Date.now() + SETUP_TOKEN_TTL_MS;
    cred.updatedAt = Date.now();
    saveAuthStore();
    res.json({ setupToken: rawSetupToken, email: cleanEmail });
  });

  app.post('/api/auth/complete-setup', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    const body = req.body as {
      email?: string;
      setupToken?: string;
      newPassword?: string;
    };
    const cleanEmail = String(body.email ?? '').trim().toLowerCase();
    const setupToken = String(body.setupToken ?? '').trim();
    const newPassword = String(body.newPassword ?? '');

    if (!cleanEmail || !setupToken || newPassword.length < 8) {
      res.status(400).json({
        error: 'Email, valid setup token, and a new password (min 8 characters) are required.',
      });
      return;
    }
    const uid = authStore.uidByEmail[cleanEmail];
    const cred = uid ? authStore.usersByUid[uid] : undefined;
    if (!cred || !cred.setupTokenHash || !cred.setupTokenExpiresAt) {
      res.status(400).json({ error: 'Setup link is invalid or already used.' });
      return;
    }
    if (Date.now() > cred.setupTokenExpiresAt) {
      res.status(400).json({ error: 'Setup link has expired. Request a new link from Admin.' });
      return;
    }
    const candidateHash = Buffer.from(hashOneTimeToken(setupToken), 'hex');
    const storedHash = Buffer.from(cred.setupTokenHash, 'hex');
    if (
      candidateHash.length !== storedHash.length ||
      !crypto.timingSafeEqual(candidateHash, storedHash)
    ) {
      res.status(400).json({ error: 'Setup token did not match.' });
      return;
    }

    const { salt, hash } = hashPassword(newPassword);
    cred.salt = salt;
    cred.passwordHash = hash;
    cred.setupTokenHash = null;
    cred.setupTokenExpiresAt = null;
    cred.updatedAt = Date.now();
    saveAuthStore();

    const usersNode = (rtdbState.tree.users as Record<string, UserProfile> | undefined) ?? {};
    const profile = usersNode[uid];
    if (!profile) {
      res.status(404).json({ error: 'User profile missing.' });
      return;
    }
    const token = signSessionToken(uid);
    setSessionCookie(req, res, token);
    res.json({
      user: {
        uid,
        email: profile.email,
        displayName: profile.displayName,
        emailVerified: true,
        providerData: [{ providerId: 'password' }],
      },
      profile,
      sessionToken: token,
      myRequests: getCallerAccessRequests(uid),
    });
  });

  // ---------- RTDB Compatible Endpoints ----------
  app.get('/api/rtdb/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify({ type: 'connected', rev: rtdbState.rev })}\n\n`);
    sseClients.add(res);

    const ping = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(ping);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(ping);
      sseClients.delete(res);
    });
  });

  app.get('/api/rtdb/get', (req, res) => {
    const rawPath = String(req.query.path ?? '');
    const segments = parseSafeSegments(rawPath);
    if (!segments) {
      res.status(400).json({ error: 'Invalid Realtime Database path.' });
      return;
    }
    const sess = getAuthenticatedSession(req);
    const readPerm = canReadPath(segments, sess?.profile ?? null);
    if (!readPerm.allowed) {
      res.status(403).json({ error: 'Permission denied by PitchPro RBAC rules.' });
      return;
    }

    let value = getValueAtPath(rtdbState.tree, segments);
    if (readPerm.filter) {
      value = readPerm.filter(value);
    }

    const orderByField = req.query.orderByChild ? String(req.query.orderByChild) : null;
    const hasEqualTo = req.query.equalTo !== undefined;
    if (orderByField && hasEqualTo && value && typeof value === 'object') {
      const rawEq = String(req.query.equalTo);
      const targetEq: unknown =
        rawEq === 'true' ? true : rawEq === 'false' ? false : rawEq;
      const filtered: Record<string, unknown> = {};
      for (const [k, item] of Object.entries(value as Record<string, Record<string, unknown>>)) {
        if (item && item[orderByField] === targetEq) {
          filtered[k] = item;
        }
      }
      value = filtered;
    }

    res.json({ value, rev: rtdbState.rev });
  });

  app.post('/api/rtdb/set', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    const sess = getAuthenticatedSession(req);
    const body = req.body as { path?: string; value?: unknown };
    const segments = parseSafeSegments(String(body.path ?? ''));
    if (!segments || segments.length === 0) {
      res.status(400).json({ error: 'Valid target path is required.' });
      return;
    }
    const check = canWriteSegments(segments, body.value, sess?.profile ?? null);
    if (!check.allowed) {
      res.status(403).json({ error: check.reason || 'Permission denied.' });
      return;
    }
    setValueAtPath(rtdbState.tree, segments, body.value);
    saveRtdb([segments.join('/')]);
    res.json({ ok: true, rev: rtdbState.rev });
  });

  app.post('/api/rtdb/update', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    const sess = getAuthenticatedSession(req);
    const body = req.body as { path?: string; updates?: Record<string, unknown> };
    const baseSegments = parseSafeSegments(String(body.path ?? ''));
    if (!baseSegments || !body.updates || typeof body.updates !== 'object') {
      res.status(400).json({ error: 'Valid base path and updates object are required.' });
      return;
    }

    const plannedWrites: Array<{ segments: string[]; value: unknown; keyPath: string }> = [];
    for (const [relKey, val] of Object.entries(body.updates)) {
      const relClean = relKey.replace(/^\/+|\/+$/g, '');
      const fullPath = [...baseSegments, ...relClean.split('/').filter(Boolean)].join('/');
      const targetSegments = parseSafeSegments(fullPath);
      if (!targetSegments || targetSegments.length === 0) {
        res.status(400).json({ error: `Invalid update path: ${relKey}` });
        return;
      }
      const check = canWriteSegments(targetSegments, val, sess?.profile ?? null);
      if (!check.allowed) {
        res.status(403).json({ error: check.reason || `Permission denied for /${fullPath}` });
        return;
      }
      plannedWrites.push({ segments: targetSegments, value: val, keyPath: fullPath });
    }

    for (const item of plannedWrites) {
      setValueAtPath(rtdbState.tree, item.segments, item.value);
    }
    saveRtdb(plannedWrites.map((w) => w.keyPath));
    res.json({ ok: true, rev: rtdbState.rev });
  });

  app.post('/api/rtdb/transaction', (req, res) => {
    if (!isSameOriginMutationAllowed(req)) {
      res.status(403).json({ error: 'Cross-origin mutation blocked.' });
      return;
    }
    const sess = getAuthenticatedSession(req);
    const body = req.body as {
      path?: string;
      expectedRev?: number;
      nextValue?: unknown;
    };
    const segments = parseSafeSegments(String(body.path ?? ''));
    if (!segments || segments.length === 0) {
      res.status(400).json({ error: 'Valid transaction path is required.' });
      return;
    }
    const check = canWriteSegments(segments, body.nextValue, sess?.profile ?? null);
    if (!check.allowed) {
      res.status(403).json({ error: check.reason || 'Permission denied.' });
      return;
    }
    if (typeof body.expectedRev === 'number' && body.expectedRev !== rtdbState.rev) {
      const latest = getValueAtPath(rtdbState.tree, segments);
      res.status(409).json({
        conflict: true,
        value: latest,
        rev: rtdbState.rev,
      });
      return;
    }
    setValueAtPath(rtdbState.tree, segments, body.nextValue);
    saveRtdb([segments.join('/')]);
    res.json({
      committed: true,
      value: body.nextValue,
      rev: rtdbState.rev,
    });
  });

  // ---------- Vite / Production Static Assets ----------
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PitchPro server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
