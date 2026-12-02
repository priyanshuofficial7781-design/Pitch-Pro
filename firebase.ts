/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';

function cleanEnv(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function isPlaceholder(val: string): boolean {
  if (!val) return true;
  const upper = val.toUpperCase();
  return (
    upper.startsWith('MY_') ||
    upper.includes('YOUR_') ||
    upper.includes('<YOUR') ||
    upper.includes('PLACEHOLDER') ||
    upper === 'UNDEFINED' ||
    upper === 'NULL' ||
    upper === 'NONE' ||
    upper === 'N/A' ||
    upper === 'TBD' ||
    upper === 'TODO' ||
    upper === 'CHANGEME' ||
    upper === 'CHANGE_ME' ||
    upper === 'EXAMPLE'
  );
}

function normalizeAndValidateDatabaseUrl(raw: string): {
  url: string;
  error: string | null;
} {
  if (!raw || isPlaceholder(raw)) {
    return { url: '', error: null };
  }

  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate) && /^[a-z0-9.-]+$/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    const isValidHost =
      host.endsWith('.firebaseio.com') || host.endsWith('.firebasedatabase.app');

    if (parsed.protocol !== 'https:' || !isValidHost) {
      return {
        url: '',
        error:
          'VITE_FIREBASE_DATABASE_URL must be a valid Firebase Realtime Database URL (e.g. https://<project>-default-rtdb.firebaseio.com or https://<project>-default-rtdb.<region>.firebasedatabase.app).',
      };
    }

    return { url: parsed.origin, error: null };
  } catch {
    return {
      url: '',
      error:
        'VITE_FIREBASE_DATABASE_URL could not be parsed. Expected https://<project>-default-rtdb.firebaseio.com.',
    };
  }
}

const rawDatabaseUrl = cleanEnv(import.meta.env.VITE_FIREBASE_DATABASE_URL);
const dbUrlCheck = normalizeAndValidateDatabaseUrl(rawDatabaseUrl);

const firebaseConfig = {
  apiKey: cleanEnv(import.meta.env.VITE_FIREBASE_API_KEY),
  authDomain: cleanEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN),
  databaseURL: dbUrlCheck.url,
  projectId: cleanEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID),
  storageBucket: cleanEnv(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET),
  messagingSenderId: cleanEnv(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID),
  appId: cleanEnv(import.meta.env.VITE_FIREBASE_APP_ID),
};

const hasCoreAuthKeys = Boolean(
  !isPlaceholder(firebaseConfig.apiKey) &&
    !isPlaceholder(firebaseConfig.authDomain) &&
    !isPlaceholder(firebaseConfig.projectId) &&
    !isPlaceholder(firebaseConfig.appId)
);

export const missingFirebaseKeys = (
  [
    ['VITE_FIREBASE_API_KEY', firebaseConfig.apiKey],
    ['VITE_FIREBASE_AUTH_DOMAIN', firebaseConfig.authDomain],
    ['VITE_FIREBASE_DATABASE_URL', firebaseConfig.databaseURL],
    ['VITE_FIREBASE_PROJECT_ID', firebaseConfig.projectId],
    ['VITE_FIREBASE_APP_ID', firebaseConfig.appId],
  ] as const
)
  .filter(([, val]) => !val || isPlaceholder(val))
  .map(([key]) => key);

let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;
let firebaseDb: Database | null = null;
let firebaseConfigError: string | null = hasCoreAuthKeys ? dbUrlCheck.error : null;

if (missingFirebaseKeys.length === 0 && !firebaseConfigError) {
  try {
    firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
    firebaseAuth = getAuth(firebaseApp);
    firebaseDb = getDatabase(firebaseApp, firebaseConfig.databaseURL);
  } catch (err) {
    firebaseApp = null;
    firebaseAuth = null;
    firebaseDb = null;
    firebaseConfigError =
      err instanceof Error
        ? err.message
        : 'Failed to initialize Firebase Authentication and Realtime Database.';
  }
}

export const isFirebaseConfigured = Boolean(
  firebaseApp && firebaseAuth && firebaseDb && !firebaseConfigError
);

export { firebaseApp, firebaseAuth, firebaseConfig, firebaseDb, firebaseConfigError };
