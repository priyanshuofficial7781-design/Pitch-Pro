/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getRedirectResult,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  linkWithCredential,
  linkWithPopup,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  unlink,
  updateProfile,
  type User,
} from 'firebase/auth';
import { equalTo, get, onValue, orderByChild, query, ref, set, update } from 'firebase/database';
import { firebaseAuth, firebaseDb, isFirebaseConfigured } from '../lib/firebase';
import {
  apiFetchJson,
  getActiveDbHandle,
  rtdbOnValue,
  rtdbRef,
  setLocalSessionToken,
} from '../services/localRtdbClient';
import { submitAccessRequest } from '../services/rtdb';
import type {
  AccessRequest,
  ScorerTier,
  SupportedLanguage,
  UserProfile,
  UserRole,
} from '../types/pitchpro';

const LANG_STORAGE_KEY = 'pitchpro_language';
const MAGIC_LINK_EMAIL_KEY = 'pitchpro_email_for_signin';

function readStoredLanguage(): SupportedLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const val = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (val === 'en' || val === 'hi' || val === 'as') return val;
  } catch {
    // Ignore storage errors
  }
  return 'en';
}

export function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Double-check your credentials or reset your password.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email. Sign in with your existing method and link providers inside your Account Security card.';
    case 'auth/weak-password':
      return 'Choose a stronger password (at least 8 characters recommended).';
    case 'auth/popup-closed-by-user':
      return 'Google Sign-In popup was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by the browser. Allow popups or use Redirect Sign-In.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.';
    case 'auth/operation-not-allowed':
      return 'This sign-in provider is not yet enabled in Firebase Console -> Authentication -> Sign-in method.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with the same email under a different sign-in provider. Sign in with that method first, then link Google/Email inside Account Security.';
    case 'auth/requires-recent-login':
    case 'auth/user-token-expired':
      return 'Your session needs fresh authentication. Please sign out and sign in again to continue.';
    case 'auth/network-request-failed':
      return 'Network interruption during authentication. Verify your internet connection and retry.';
    case 'auth/invalid-action-code':
    case 'auth/expired-action-code':
      return 'This sign-in or verification link has expired or was already used. Request a fresh link.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed.';
  }
}

interface LocalAuthApiResponse {
  authenticated?: boolean;
  user: {
    uid: string;
    email: string;
    displayName: string;
    emailVerified: boolean;
    providerData: Array<{ providerId: string }>;
  } | null;
  profile: UserProfile | null;
  sessionToken: string | null;
  myRequests?: AccessRequest[];
  hasAdmin?: boolean;
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  myRequests: AccessRequest[];
  loading: boolean;
  authMode: 'firebase' | 'built_in_server';
  needsAdminBootstrap: boolean;
  authInitStage: string;
  authError: string | null;
  emailVerified: boolean;
  linkedProviderIds: string[];
  magicLinkPendingConfirmation: boolean;
  language: SupportedLanguage;
  setLanguage: (lang: SupportedLanguage) => void;
  signIn: (email: string, password: string) => Promise<void>;
  bootstrapAdmin: (input: { displayName: string; email: string; password: string }) => Promise<void>;
  completeInvitedSetup: (input: {
    email: string;
    setupToken: string;
    newPassword: string;
  }) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  generateAdminResetPath: (email: string) => Promise<string | null>;
  signInWithGoogle: (useRedirect?: boolean) => Promise<void>;
  sendMagicLink: (email: string) => Promise<void>;
  completeMagicLinkSignIn: (emailOverride?: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  linkGoogleAccount: () => Promise<void>;
  linkEmailPasswordAccount: (email: string, password: string) => Promise<void>;
  unlinkAuthProvider: (providerId: string) => Promise<void>;
  registerAndRequestAccess: (input: {
    email: string;
    password: string;
    displayName: string;
    requestedRole: Exclude<UserRole, 'admin' | 'public_viewer'>;
    requestedTournamentId?: string | null;
    requestedFranchiseId?: string | null;
    requestedFranchiseName?: string | null;
    requestedScorerTier?: ScorerTier | null;
    notes?: string;
  }) => Promise<void>;
  requestAdditionalRole: (input: {
    requestedRole: Exclude<UserRole, 'admin' | 'public_viewer'>;
    requestedTournamentId?: string | null;
    requestedFranchiseId?: string | null;
    requestedFranchiseName?: string | null;
    requestedScorerTier?: ScorerTier | null;
    notes?: string;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const authMode: 'firebase' | 'built_in_server' = isFirebaseConfigured
    ? 'firebase'
    : 'built_in_server';

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [myRequests, setMyRequests] = useState<AccessRequest[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [needsAdminBootstrap, setNeedsAdminBootstrap] = useState<boolean>(false);
  const [authInitStage, setAuthInitStage] = useState<string>(
    isFirebaseConfigured
      ? 'Connecting to Firebase Auth & Realtime Database...'
      : 'Connecting to PitchPro Server...'
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [magicLinkPendingConfirmation, setMagicLinkPendingConfirmation] = useState(false);
  const [language, setLanguageState] = useState<SupportedLanguage>(readStoredLanguage);

  const applyLocalSession = (data: LocalAuthApiResponse) => {
    setLocalSessionToken(data.sessionToken ?? null);
    setFirebaseUser((data.user as unknown as User) ?? null);
    setProfile(data.profile ?? null);
    setMyRequests(Array.isArray(data.myRequests) ? data.myRequests : []);
    if (typeof data.hasAdmin === 'boolean') {
      setNeedsAdminBootstrap(!data.hasAdmin);
    }
    if (data.profile?.preferredLanguage) {
      setLanguageState(data.profile.preferredLanguage);
    }
  };

  const setLanguage = (lang: SupportedLanguage) => {
    setLanguageState(lang);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Ignore storage errors
    }
    if (isFirebaseConfigured && firebaseDb && firebaseUser && profile && navigator.onLine) {
      void update(ref(firebaseDb, `users/${firebaseUser.uid}`), {
        preferredLanguage: lang,
        updatedAt: Date.now(),
      }).catch(() => {
        // Non-blocking preference sync
      });
    } else if (!isFirebaseConfigured && profile && navigator.onLine) {
      void apiFetchJson('/api/rtdb/update', {
        method: 'POST',
        body: JSON.stringify({
          path: `users/${profile.uid}`,
          updates: { preferredLanguage: lang, updatedAt: Date.now() },
        }),
      }).catch(() => {
        // Non-blocking preference sync
      });
    }
  };

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  // Built-In Server Mode bootstrap + live SSE sync for active user profile & requests
  useEffect(() => {
    const minSplashTimer = new Promise((resolve) => setTimeout(resolve, 5000));

    if (isFirebaseConfigured) {
      void minSplashTimer.then(() => {});
      return;
    }

    let cancelled = false;
    setAuthInitStage('Initializing PitchPro experience...');

    Promise.all([
      apiFetchJson<LocalAuthApiResponse>('/api/auth/session').catch(() => null),
      minSplashTimer,
    ])
      .then(([res]) => {
        if (cancelled) return;
        if (res) {
          applyLocalSession(res);
        }
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (isFirebaseConfigured || !profile?.uid) return;
    const db = getActiveDbHandle();
    if (!db) return;

    const unsubProfile = rtdbOnValue(
      rtdbRef(db, `users/${profile.uid}`),
      (snap) => {
        const latest = snap.val() as UserProfile | null;
        if (latest) {
          setProfile(latest);
        }
      },
      () => {
        // Ignore non-fatal poll errors
      }
    );

    const unsubReqs = rtdbOnValue(
      rtdbRef(db, 'accessRequests'),
      (snap) => {
        const all = snap.val() as Record<string, AccessRequest> | null;
        if (!all) {
          setMyRequests([]);
          return;
        }
        const mine = Object.values(all)
          .filter((r) => r && r.uid === profile.uid)
          .sort((a, b) => b.createdAt - a.createdAt);
        setMyRequests(mine);
      },
      () => {
        // Ignore
      }
    );

    return () => {
      unsubProfile();
      unsubReqs();
    };
  }, [profile?.uid]);

  // Firebase Web SDK Mode listener
  useEffect(() => {
    if (!isFirebaseConfigured || !firebaseAuth || !firebaseDb) {
      return;
    }

    let unsubProfile: (() => void) | null = null;
    let unsubRequests: (() => void) | null = null;

    void setPersistence(firebaseAuth, browserLocalPersistence).catch(() => {
      // Fallback to Firebase default persistence
    });

    void getRedirectResult(firebaseAuth).catch((err) => {
      setAuthError(mapFirebaseAuthError(err));
    });

    if (typeof window !== 'undefined' && isSignInWithEmailLink(firebaseAuth, window.location.href)) {
      const storedEmail = window.localStorage.getItem(MAGIC_LINK_EMAIL_KEY);
      if (storedEmail) {
        setAuthInitStage('Verifying email magic-link session...');
        void signInWithEmailLink(firebaseAuth, storedEmail, window.location.href)
          .then(() => {
            window.localStorage.removeItem(MAGIC_LINK_EMAIL_KEY);
            window.history.replaceState({}, document.title, window.location.pathname);
          })
          .catch((err) => {
            setAuthError(mapFirebaseAuthError(err));
          });
      } else {
        setMagicLinkPendingConfirmation(true);
      }
    }

    const unsubAuth = onAuthStateChanged(firebaseAuth, async (user) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }
      if (unsubRequests) {
        unsubRequests();
        unsubRequests = null;
      }

      setFirebaseUser(user);

      if (!user) {
        setProfile(null);
        setMyRequests([]);
        setLoading(false);
        return;
      }

      setAuthInitStage('Synchronizing role permissions...');

      try {
        const userRef = ref(firebaseDb!, `users/${user.uid}`);
        const snap = await get(userRef);

        if (!snap.exists()) {
          const now = Date.now();
          const initialProfile: UserProfile = {
            uid: user.uid,
            email: user.email ?? '',
            displayName: user.displayName || user.email?.split('@')[0] || 'Member',
            role: 'public_viewer',
            status: 'active',
            franchiseId: null,
            scorerTier: null,
            preferredLanguage: readStoredLanguage(),
            createdAt: now,
            updatedAt: now,
          };
          await set(userRef, initialProfile);
        }

        unsubProfile = onValue(
          userRef,
          (profileSnap) => {
            const val = profileSnap.val() as UserProfile | null;
            setProfile(val);
            if (val?.preferredLanguage) {
              setLanguageState(val.preferredLanguage);
              try {
                window.localStorage.setItem(LANG_STORAGE_KEY, val.preferredLanguage);
              } catch {
                // Ignore
              }
            }
            setLoading(false);
          },
          (err) => {
            setAuthError(err.message);
            setLoading(false);
          }
        );

        const myReqQuery = query(
          ref(firebaseDb!, 'accessRequests'),
          orderByChild('uid'),
          equalTo(user.uid)
        );
        unsubRequests = onValue(
          myReqQuery,
          (reqSnap) => {
            const all = reqSnap.val() as Record<string, AccessRequest> | null;
            if (!all) {
              setMyRequests([]);
              return;
            }
            const mine = Object.values(all).sort((a, b) => b.createdAt - a.createdAt);
            setMyRequests(mine);
          },
          () => {
            setMyRequests([]);
          }
        );
      } catch (err) {
        setAuthError(mapFirebaseAuthError(err));
        setLoading(false);
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
      if (unsubRequests) unsubRequests();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    setAuthError(null);
    if (!isFirebaseConfigured || !firebaseAuth) {
      const res = await apiFetchJson<LocalAuthApiResponse>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      applyLocalSession(res);
      return;
    }
    try {
      await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const bootstrapAdmin = async (input: {
    displayName: string;
    email: string;
    password: string;
  }) => {
    setAuthError(null);
    const res = await apiFetchJson<LocalAuthApiResponse>('/api/auth/bootstrap-admin', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    applyLocalSession({ ...res, hasAdmin: true });
    setNeedsAdminBootstrap(false);
  };

  const completeInvitedSetup = async (input: {
    email: string;
    setupToken: string;
    newPassword: string;
  }) => {
    setAuthError(null);
    const res = await apiFetchJson<LocalAuthApiResponse>('/api/auth/complete-setup', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    applyLocalSession(res);
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    await apiFetchJson<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  };

  const generateAdminResetPath = async (email: string): Promise<string | null> => {
    if (isFirebaseConfigured) return null;
    const res = await apiFetchJson<{ setupToken: string; email: string }>(
      '/api/auth/admin-reset-token',
      {
        method: 'POST',
        body: JSON.stringify({ email }),
      }
    );
    return `/login?setupToken=${encodeURIComponent(res.setupToken)}&email=${encodeURIComponent(res.email)}`;
  };

  const signInWithGoogle = async (useRedirect = false) => {
    if (!firebaseAuth) {
      throw new Error(
        'Google Sign-In requires Firebase Console OAuth configuration. Use Email & Password Sign-In below.'
      );
    }
    setAuthError(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      if (useRedirect) {
        await signInWithRedirect(firebaseAuth, provider);
      } else {
        await signInWithPopup(firebaseAuth, provider);
      }
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const sendMagicLink = async (email: string) => {
    if (!firebaseAuth) {
      throw new Error(
        'Passwordless email link requires Firebase Authentication. Use Email & Password Sign-In below.'
      );
    }
    const clean = email.trim();
    if (!clean) {
      throw new Error('Enter your email address to receive a sign-in link.');
    }
    setAuthError(null);
    try {
      const continueUrl = `${window.location.origin}/login`;
      await sendSignInLinkToEmail(firebaseAuth, clean, {
        url: continueUrl,
        handleCodeInApp: true,
      });
      window.localStorage.setItem(MAGIC_LINK_EMAIL_KEY, clean);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const completeMagicLinkSignIn = async (emailOverride?: string) => {
    if (!firebaseAuth) {
      throw new Error('Firebase Authentication is not configured.');
    }
    const email = (emailOverride ?? window.localStorage.getItem(MAGIC_LINK_EMAIL_KEY) ?? '').trim();
    if (!email) {
      throw new Error('Enter the email address used to request this magic sign-in link.');
    }
    try {
      await signInWithEmailLink(firebaseAuth, email, window.location.href);
      window.localStorage.removeItem(MAGIC_LINK_EMAIL_KEY);
      setMagicLinkPendingConfirmation(false);
      window.history.replaceState({}, document.title, window.location.pathname);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const sendPasswordReset = async (email: string) => {
    if (!isFirebaseConfigured || !firebaseAuth) {
      if (profile?.role === 'admin' && email.trim()) {
        await generateAdminResetPath(email.trim());
        return;
      }
      throw new Error(
        'Built-In Server Mode has no external email mailer. Signed-in users can change their password inside Account Security, or ask Admin to generate a reset link.'
      );
    }
    if (!email.trim()) {
      throw new Error('Enter your email address to receive a password reset link.');
    }
    try {
      await sendPasswordResetEmail(firebaseAuth, email.trim());
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const resendVerificationEmail = async () => {
    if (!firebaseAuth?.currentUser) {
      throw new Error('Sign in first to send an email verification link.');
    }
    try {
      await sendEmailVerification(firebaseAuth.currentUser);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const refreshVerificationStatus = async () => {
    if (!isFirebaseConfigured) return Boolean(firebaseUser?.emailVerified);
    if (!firebaseAuth?.currentUser) return false;
    await reload(firebaseAuth.currentUser);
    const updatedUser = firebaseAuth.currentUser;
    setFirebaseUser({ ...updatedUser } as User);
    return Boolean(updatedUser.emailVerified);
  };

  const linkGoogleAccount = async () => {
    if (!firebaseAuth?.currentUser) {
      throw new Error('Sign in with Firebase Auth before linking Google.');
    }
    try {
      const provider = new GoogleAuthProvider();
      const res = await linkWithPopup(firebaseAuth.currentUser, provider);
      setFirebaseUser(res.user);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const linkEmailPasswordAccount = async (email: string, password: string) => {
    if (!firebaseAuth?.currentUser) {
      throw new Error('Sign in with Firebase Auth before linking an email & password credential.');
    }
    if (password.length < 8) {
      throw new Error('Choose a password with at least 8 characters.');
    }
    try {
      const cred = EmailAuthProvider.credential(email.trim(), password);
      const res = await linkWithCredential(firebaseAuth.currentUser, cred);
      setFirebaseUser(res.user);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const unlinkAuthProvider = async (providerId: string) => {
    if (!firebaseAuth?.currentUser) return;
    if ((firebaseAuth.currentUser.providerData?.length ?? 0) <= 1) {
      throw new Error('Keep at least one linked login provider on your account.');
    }
    try {
      const res = await unlink(firebaseAuth.currentUser, providerId);
      setFirebaseUser(res);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const registerAndRequestAccess = async (input: {
    email: string;
    password: string;
    displayName: string;
    requestedRole: Exclude<UserRole, 'admin' | 'public_viewer'>;
    requestedTournamentId?: string | null;
    requestedFranchiseId?: string | null;
    requestedFranchiseName?: string | null;
    requestedScorerTier?: ScorerTier | null;
    notes?: string;
  }) => {
    setAuthError(null);
    if (!isFirebaseConfigured || !firebaseAuth || !firebaseDb) {
      const res = await apiFetchJson<LocalAuthApiResponse>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      applyLocalSession(res);
      return;
    }

    try {
      const cred = await createUserWithEmailAndPassword(
        firebaseAuth,
        input.email.trim(),
        input.password
      );
      await updateProfile(cred.user, { displayName: input.displayName.trim() });
      void sendEmailVerification(cred.user).catch(() => {});

      const now = Date.now();
      const baseProfile: UserProfile = {
        uid: cred.user.uid,
        email: input.email.trim(),
        displayName: input.displayName.trim(),
        role: 'public_viewer',
        status: 'active',
        franchiseId: null,
        scorerTier: null,
        preferredLanguage: language,
        createdAt: now,
        updatedAt: now,
      };

      await set(ref(firebaseDb, `users/${cred.user.uid}`), baseProfile);

      await submitAccessRequest(baseProfile, {
        requestedRole: input.requestedRole,
        requestedTournamentId: input.requestedTournamentId ?? null,
        requestedFranchiseId: input.requestedFranchiseId ?? null,
        requestedFranchiseName: input.requestedFranchiseName ?? null,
        requestedScorerTier: input.requestedScorerTier ?? null,
        notes: input.notes ?? '',
      });
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const requestAdditionalRole = async (input: {
    requestedRole: Exclude<UserRole, 'admin' | 'public_viewer'>;
    requestedTournamentId?: string | null;
    requestedFranchiseId?: string | null;
    requestedFranchiseName?: string | null;
    requestedScorerTier?: ScorerTier | null;
    notes?: string;
  }) => {
    if (!profile) {
      throw new Error('You must be signed in to submit an access request.');
    }
    await submitAccessRequest(profile, input);
  };

  const signOut = async () => {
    if (!isFirebaseConfigured || !firebaseAuth) {
      await apiFetchJson('/api/auth/logout', { method: 'POST' }).catch(() => {});
      setLocalSessionToken(null);
      setFirebaseUser(null);
      setProfile(null);
      setMyRequests([]);
      return;
    }
    await firebaseSignOut(firebaseAuth);
    setProfile(null);
    setMyRequests([]);
  };

  const linkedProviderIds = (firebaseUser?.providerData ?? []).map((p) => p.providerId);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        myRequests,
        loading,
        authMode,
        needsAdminBootstrap,
        authInitStage,
        authError,
        emailVerified: Boolean(firebaseUser?.emailVerified),
        linkedProviderIds,
        magicLinkPendingConfirmation,
        language,
        setLanguage,
        signIn,
        bootstrapAdmin,
        completeInvitedSetup,
        changePassword,
        generateAdminResetPath,
        signInWithGoogle,
        sendMagicLink,
        completeMagicLinkSignIn,
        sendPasswordReset,
        resendVerificationEmail,
        refreshVerificationStatus,
        linkGoogleAccount,
        linkEmailPasswordAccount,
        unlinkAuthProvider,
        registerAndRequestAccess,
        requestAdditionalRole,
        signOut,
        clearAuthError: () => setAuthError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
