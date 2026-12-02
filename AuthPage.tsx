/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Link2,
  Lock,
  Mail,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Unlink,
  UserPlus,
} from 'lucide-react';
import stadiumHeroImg from '../assets/images/stadium_broadcast_hero_1796154148377.jpg';
import trophyCrestImg from '../assets/images/cricket_trophy_crest_1796157261283.jpg';
import {
  ErrorBanner,
  FirebaseSetupNotice,
  GlassPanel,
  RoleHeroBanner,
  formatRoleLabel,
} from '../components/ui/BroadcastPrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { getTranslation } from '../i18n/translations';
import { subscribeCollection, subscribePublishedTournaments } from '../services/rtdb';
import type { Franchise, ScorerTier, Tournament, UserRole } from '../types/pitchpro';

type AuthTab = 'signin' | 'magic_link' | 'request_access';

function getWorkspacePathForRole(role: UserRole | undefined): { path: string; label: string } {
  switch (role) {
    case 'admin':
      return { path: '/admin', label: 'Open Admin Command Center' };
    case 'franchise_owner':
      return { path: '/franchise', label: 'Open Franchise War Room' };
    case 'auctioneer':
      return { path: '/auctioneer', label: 'Open Auctioneer Desk' };
    case 'scorer':
      return { path: '/scorer', label: 'Open Live Scoring Console' };
    default:
      return { path: '/live', label: 'Open Live Broadcast Hub' };
  }
}

export const AuthPage: React.FC = () => {
  const {
    firebaseUser,
    profile,
    myRequests,
    language,
    authMode,
    needsAdminBootstrap,
    authError,
    emailVerified,
    linkedProviderIds,
    magicLinkPendingConfirmation,
    signIn,
    bootstrapAdmin,
    completeInvitedSetup,
    changePassword,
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
  } = useAuth();
  const isOnline = useOnlineStatus();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const t = getTranslation(language);

  const isFirebaseMode = authMode === 'firebase';
  const setupTokenParam = searchParams.get('setupToken') ?? '';
  const setupEmailParam = searchParams.get('email') ?? '';

  const [tab, setTab] = useState<AuthTab>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [magicEmail, setMagicEmail] = useState('');
  const [confirmMagicEmail, setConfirmMagicEmail] = useState('');

  // First-Run Admin Bootstrap state (Built-In Server Mode only, locks once claimed)
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  // Invited / Reset password setup token state
  const [setupEmail, setSetupEmail] = useState(setupEmailParam);
  const [setupNewPassword, setSetupNewPassword] = useState('');

  // Change Password state (Built-In Server Mode signed-in)
  const [currentPw, setCurrentPw] = useState('');
  const [nextPw, setNextPw] = useState('');

  // Account Linking fields (Firebase mode)
  const [linkEmail, setLinkEmail] = useState('');
  const [linkPassword, setLinkPassword] = useState('');

  // Role request fields
  const [requestedRole, setRequestedRole] = useState<
    Exclude<UserRole, 'admin' | 'public_viewer'>
  >('franchise_owner');
  const [requestedFranchiseId, setRequestedFranchiseId] = useState('');
  const [requestedFranchiseName, setRequestedFranchiseName] = useState('');
  const [requestedScorerTier, setRequestedScorerTier] = useState<ScorerTier>('scorer');
  const [notes, setNotes] = useState('');

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [franchises, setFranchises] = useState<Franchise[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [showSetupGuide, setShowSetupGuide] = useState(false);

  useEffect(() => {
    if (setupEmailParam && !setupEmail) {
      setSetupEmail(setupEmailParam);
    }
  }, [setupEmailParam, setupEmail]);

  useEffect(() => {
    const unsub = subscribePublishedTournaments(
      Boolean(profile && profile.role !== 'public_viewer'),
      (list) => {
        setTournaments(list);
        if (list.length > 0 && !selectedTournamentId) {
          setSelectedTournamentId(list[0].id);
        }
      }
    );
    return () => unsub();
  }, [selectedTournamentId, profile]);

  useEffect(() => {
    if (!selectedTournamentId) {
      setFranchises([]);
      return;
    }
    const unsub = subscribeCollection<Franchise>(`franchises/${selectedTournamentId}`, setFranchises);
    return () => unsub();
  }, [selectedTournamentId]);

  const currentHost =
    typeof window !== 'undefined' ? window.location.hostname : 'localhost';

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    if (adminPassword.length < 8) {
      setError('Admin password must be at least 8 characters long.');
      return;
    }
    setSubmitting(true);
    try {
      await bootstrapAdmin({
        displayName: adminName.trim(),
        email: adminEmail.trim(),
        password: adminPassword,
      });
      setAdminPassword('');
      navigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize Admin account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteInvitedSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    if (setupNewPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    setSubmitting(true);
    try {
      await completeInvitedSetup({
        email: setupEmail.trim(),
        setupToken: setupTokenParam,
        newPassword: setupNewPassword,
      });
      setSetupNewPassword('');
      setSearchParams({}, { replace: true });
      setSuccessMessage('Password configured and session started.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete account setup.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    if (nextPw.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    setSubmitting(true);
    try {
      await changePassword(currentPw, nextPw);
      setCurrentPw('');
      setNextPw('');
      setSuccessMessage('Your password has been updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      await signIn(email, password);
      navigate('/live');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async (useRedirect = false) => {
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      await signInWithGoogle(useRedirect);
      if (!useRedirect) navigate('/live');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      await sendMagicLink(magicEmail);
      setSuccessMessage(
        `Passwordless sign-in link sent to ${magicEmail}. Open the link in your inbox on this browser (or enter your email when prompted).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send magic sign-in link.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteCrossDeviceMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await completeMagicLinkSignIn(confirmMagicEmail);
      setSuccessMessage('Magic link verified and signed in.');
      navigate('/live');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete magic-link sign-in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordReset = async () => {
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      const targetEmail = profile?.email ?? email;
      await sendPasswordReset(targetEmail);
      setSuccessMessage(`Password reset email sent to ${targetEmail}. Check your inbox.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      await resendVerificationEmail();
      setSuccessMessage('Verification email sent. Click Refresh Status after verifying in your inbox.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshVerification = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const verified = await refreshVerificationStatus();
      setSuccessMessage(
        verified
          ? 'Email address verified on Firebase Authentication.'
          : 'Email not verified yet — check your inbox or spam folder.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh status.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLinkGoogle = async () => {
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      await linkGoogleAccount();
      setSuccessMessage('Google Sign-In linked to your PitchPro account.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to link Google account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLinkEmailPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      await linkEmailPasswordAccount(linkEmail || profile?.email || '', linkPassword);
      setLinkPassword('');
      setSuccessMessage('Email & Password login linked to your account.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to link Email & Password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlink = async (providerId: string) => {
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      await unlinkAuthProvider(providerId);
      setSuccessMessage(`Unlinked ${providerId}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unlink provider.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterAndRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    setSubmitting(true);
    try {
      await registerAndRequestAccess({
        email,
        password,
        displayName,
        requestedRole,
        requestedTournamentId: selectedTournamentId || null,
        requestedFranchiseId:
          requestedRole === 'franchise_owner' && requestedFranchiseId
            ? requestedFranchiseId
            : null,
        requestedFranchiseName:
          requestedRole === 'franchise_owner' ? requestedFranchiseName.trim() || null : null,
        requestedScorerTier: requestedRole === 'scorer' ? requestedScorerTier : null,
        notes: notes.trim(),
      });
      setSuccessMessage(
        isFirebaseMode
          ? 'Account created (verification email sent) and access request queued for Admin approval. Accounts default strictly to Public Viewer until approved.'
          : 'Account created and access request queued for Admin approval. Your account defaults to Public Viewer until approved by Tournament Admin.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit access request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExistingUserRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);
    try {
      await requestAdditionalRole({
        requestedRole,
        requestedTournamentId: selectedTournamentId || null,
        requestedFranchiseId:
          requestedRole === 'franchise_owner' && requestedFranchiseId
            ? requestedFranchiseId
            : null,
        requestedFranchiseName:
          requestedRole === 'franchise_owner' ? requestedFranchiseName.trim() || null : null,
        requestedScorerTier: requestedRole === 'scorer' ? requestedScorerTier : null,
        notes: notes.trim(),
      });
      setSuccessMessage('Role access request sent to Tournament Admin for review.');
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit request.');
    } finally {
      setSubmitting(false);
    }
  };

  const displayError = error || authError;
  const hasGoogle = linkedProviderIds.includes('google.com');
  const hasPassword = linkedProviderIds.includes('password');
  const workspace = getWorkspacePathForRole(profile?.role);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <FirebaseSetupNotice />

      <RoleHeroBanner
        compact
        kicker="PitchPro Identity & Access Gateway"
        title="Authenticated Broadcast Operations"
        subtitle={
          isFirebaseMode
            ? 'Sign in with Google, Email/Password, or Passwordless Email Link. Role privileges are verified server-side via Firebase Realtime Database rules and require Admin approval.'
            : 'PitchPro Built-In Auth & Live Sync Server is active. Sign in with Email & Password or request Franchise Owner, Auctioneer, or Scorer access directly — no Firebase Console configuration needed.'
        }
        imageSrc={stadiumHeroImg}
        imageAlt="International cricket stadium broadcast overview"
        rightSlot={
          <button
            type="button"
            onClick={() => setShowSetupGuide((prev) => !prev)}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#D4AF37]/35 bg-[#D4AF37]/12 px-4 text-xs font-semibold text-[#F4D576] hover:bg-[#D4AF37]/20 transition whitespace-nowrap"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {showSetupGuide ? 'Hide External Firebase Guide' : 'Optional Firebase Setup Guide'}
          </button>
        }
      />

      {magicLinkPendingConfirmation && isFirebaseMode && (
        <GlassPanel accent="gold" className="p-5 sm:p-6">
          <form
            onSubmit={handleCompleteCrossDeviceMagicLink}
            className="flex flex-col gap-4 sm:flex-row sm:items-end"
          >
            <div className="flex-1">
              <p className="text-xs font-semibold text-[#F4D576]">Magic Link Detected</p>
              <h2 className="font-display text-lg font-bold text-white mt-0.5">
                Confirm your email to complete sign-in
              </h2>
              <input
                type="email"
                required
                value={confirmMagicEmail}
                onChange={(e) => setConfirmMagicEmail(e.target.value)}
                placeholder="Enter the email address that requested this link"
                className="mt-2.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={submitting || !isOnline}
              className="gold-metallic-btn min-h-[44px] rounded-xl px-5 text-sm font-semibold transition whitespace-nowrap disabled:opacity-50"
            >
              Complete Magic Sign-In
            </button>
          </form>
        </GlassPanel>
      )}

      {showSetupGuide && (
        <GlassPanel accent="obsidian" className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <p className="text-xs font-semibold text-[#F4D576]">
                Optional External Cloud Mode · Firebase Spark Plan
              </p>
              <h2 className="font-display text-lg font-bold text-white">
                Connecting External Firebase Console (Optional — Built-In Server Works Out of the Box)
              </h2>
            </div>
            <span className="text-xs text-slate-400">No billing account · No SMS/Phone Auth</span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4 text-xs leading-relaxed text-slate-300">
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-1.5">
              <p className="font-semibold text-white">1. Enable Sign-In Providers</p>
              <p>
                Open <strong className="text-white">Authentication → Sign-in method</strong>.
                Enable <strong className="text-[#F4D576]">Google</strong> (set support email) and{' '}
                <strong className="text-[#F4D576]">Email/Password</strong> (toggle{' '}
                <em>Email link</em> ON for magic-link login).
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-1.5">
              <p className="font-semibold text-white">2. Authorize Domains</p>
              <p>
                Open <strong className="text-white">Authentication → Settings → Authorized domains</strong>{' '}
                and add your app hostname: <code className="text-[#F4D576]">{currentHost}</code> (plus{' '}
                <code className="text-[#F4D576]">localhost</code> for local testing).
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-1.5">
              <p className="font-semibold text-white">3. Realtime Database &amp; Rules</p>
              <p>
                Create a free Spark <strong className="text-white">Realtime Database</strong> and
                deploy <code className="text-[#F4D576]">database.rules.json</code>. Configure the
                Web App <code className="text-[#F4D576]">VITE_FIREBASE_*</code> variables.
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-1.5">
              <p className="font-semibold text-white">4. Provision First Admin</p>
              <p>
                Sign up or create your Admin user in Firebase Auth, then set{' '}
                <code className="text-[#F4D576]">/users/&#123;uid&#125;/role = &quot;admin&quot;</code>{' '}
                and <code className="text-[#F4D576]">status = &quot;active&quot;</code> in RTDB.
              </p>
            </div>
          </div>
        </GlassPanel>
      )}

      {/* One-time Invite / Reset Password Setup Card when ?setupToken= is present */}
      {!isFirebaseMode && setupTokenParam && !profile && (
        <GlassPanel accent="gold" className="p-6">
          <form onSubmit={handleCompleteInvitedSetup} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <p className="text-xs font-semibold text-[#F4D576]">
                  Account Password Setup Link
                </p>
                <h2 className="font-display text-lg font-bold text-white">
                  Set Your Private PitchPro Password
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSearchParams({}, { replace: true })}
                className="text-xs text-slate-400 hover:text-white"
              >
                Cancel setup
              </button>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block text-xs font-medium text-slate-300">
                Account Email
                <input
                  type="email"
                  required
                  value={setupEmail}
                  onChange={(e) => setSetupEmail(e.target.value)}
                  placeholder="member@tournament.org"
                  className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                />
              </label>
              <label className="block text-xs font-medium text-slate-300">
                New Password (min 8 chars)
                <input
                  type="password"
                  required
                  minLength={8}
                  value={setupNewPassword}
                  onChange={(e) => setSetupNewPassword(e.target.value)}
                  placeholder="Create a strong private password"
                  className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={submitting || !isOnline}
              className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 text-sm font-semibold transition disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4" />
              {submitting ? 'Completing Setup...' : 'Save Password & Sign In'}
            </button>
          </form>
        </GlassPanel>
      )}

      {/* First-Run One-Time Admin Setup Card (Only shown when no Admin exists yet) */}
      {!isFirebaseMode && needsAdminBootstrap && !profile && (
        <GlassPanel accent="gold" className="p-6 sm:p-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <p className="text-xs font-semibold text-[#F4D576]">
                First-Run Setup · One-Time Admin Claim
              </p>
              <h2 className="font-display text-xl font-bold text-white mt-0.5">
                Initialize Primary Tournament Admin Account
              </h2>
            </div>
            <span className="rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-3 py-1 text-[11px] font-semibold text-[#F4D576]">
              Locks Permanently Once Claimed
            </span>
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            No Admin account exists on this PitchPro server yet. Create your Admin account below to
            unlock Tournament Config, Franchise Approvals, Player Vault, Auction Controls, and
            Match Fixtures.
          </p>
          <form onSubmit={handleBootstrapAdmin} className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="block text-xs font-medium text-slate-300">
              Admin Full Name
              <input
                type="text"
                required
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="Tournament Director"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </label>
            <label className="block text-xs font-medium text-slate-300">
              Admin Email Address
              <input
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="director@tournament.org"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </label>
            <label className="block text-xs font-medium text-slate-300">
              Admin Password (min 8 chars)
              <input
                type="password"
                required
                minLength={8}
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Choose strong password"
                className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
              />
            </label>
            <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-slate-400">
                Credentials are hashed with scrypt and stored locally in server auth storage.
              </span>
              <button
                type="submit"
                disabled={submitting || !isOnline}
                className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-6 text-sm font-semibold transition disabled:opacity-50"
              >
                <ShieldCheck className="h-4 w-4" />
                {submitting ? 'Creating Admin...' : 'Initialize Admin Account'}
              </button>
            </div>
          </form>
        </GlassPanel>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        {/* Left Trophy / Architecture Column */}
        <GlassPanel accent="obsidian" className="lg:col-span-5 p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="relative mb-6 overflow-hidden rounded-2xl border border-[#D4AF37]/25 bg-[#050A14]">
              <img
                src={trophyCrestImg}
                alt="PitchPro Championship Trophy"
                referrerPolicy="no-referrer"
                className="h-44 w-full object-cover opacity-80"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#050A14] via-transparent to-transparent" />
              <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-xs">
                <span className="font-semibold text-[#F4D576]">PitchPro Security Architecture</span>
                <span className="text-slate-300">
                  {isFirebaseMode ? 'Firebase Spark' : 'Built-In Server'}
                </span>
              </div>
            </div>

            <h2 className="font-display text-xl font-bold text-white text-balance">
              {t.slogan}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
              {isFirebaseMode
                ? 'Every protected role route enforces Firebase Authentication tokens plus Realtime Database RBAC rules. Client-side selections never elevate account privileges.'
                : 'Every protected role route enforces signed server sessions, scrypt password hashing, and server-side RBAC rules. Client-side selections never elevate account privileges.'}
            </p>

            <div className="mt-6 space-y-3 border-t border-white/10 pt-5 text-xs leading-relaxed text-slate-300">
              <p>
                <strong className="text-white">No Public Admin Signup:</strong>{' '}
                {t.noPublicAdminSignup}
              </p>
              <p>
                <strong className="text-white">Role Approval Workflow:</strong> Self-registered
                Franchise Owners, Auctioneers, and Scorers start as Public Viewers until approved by
                the Tournament Admin.
              </p>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-white/10 text-xs text-slate-400">
            Zero billing required · Real-time auction &amp; scoring synchronization
          </div>
        </GlassPanel>

        {/* Right Interactive Auth / Account Security Panel */}
        <GlassPanel accent="gold" className="lg:col-span-7 p-6 sm:p-8">
          {profile ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-5">
                <div>
                  <p className="text-xs text-[#F4D576]">Authenticated Session</p>
                  <h2 className="font-display text-2xl font-bold text-white mt-0.5">
                    {profile.displayName}
                  </h2>
                  <p className="text-xs text-slate-300 mt-1">
                    {profile.email} · {formatRoleLabel(profile.role)} ·{' '}
                    <span className="capitalize">{profile.status}</span>
                    {profile.scorerTier ? ` · ${formatRoleLabel(profile.scorerTier)}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Link
                    to={workspace.path}
                    className="gold-metallic-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold whitespace-nowrap"
                  >
                    {workspace.label}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  {isFirebaseMode && (
                    <button
                      type="button"
                      disabled={submitting || !isOnline}
                      onClick={handlePasswordReset}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
                    >
                      <Mail className="h-3.5 w-3.5 text-[#D4AF37]" />
                      {t.resetPassword}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => signOut()}
                    className="min-h-[42px] rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-white hover:bg-white/10"
                  >
                    {t.signOut}
                  </button>
                </div>
              </div>

              {profile.status === 'suspended' && (
                <ErrorBanner title="Account Suspended" message={t.accountSuspendedNotice} />
              )}
              {displayError && (
                <ErrorBanner message={displayError} onDismiss={() => setError(null)} />
              )}
              {successMessage && (
                <div className="flex items-start gap-3 rounded-xl border border-emerald-500/35 bg-emerald-950/40 p-4 text-sm text-emerald-100">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                  <p>{successMessage}</p>
                </div>
              )}

              {isFirebaseMode ? (
                /* Email Verification + Multi-Method Account Linking (Firebase Mode) */
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-b border-white/10 pb-5">
                  <div className="rounded-xl border border-white/10 bg-[#050A14]/70 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold text-white">
                        Email Verification
                      </h3>
                      <span
                        className={`text-xs font-semibold ${
                          emailVerified ? 'text-emerald-300' : 'text-amber-300'
                        }`}
                      >
                        {emailVerified ? 'Verified' : 'Unverified'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400">
                      {emailVerified
                        ? 'Your email address is verified with Firebase Authentication.'
                        : 'Verify your email inbox to confirm identity for tournament communications.'}
                    </p>
                    {!emailVerified && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={submitting || !isOnline}
                          onClick={handleResendVerification}
                          className="min-h-[38px] rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/15 px-3 text-xs font-semibold text-[#F4D576] hover:bg-[#D4AF37]/25 disabled:opacity-50"
                        >
                          Send Verification Email
                        </button>
                        <button
                          type="button"
                          disabled={submitting || !isOnline}
                          onClick={handleRefreshVerification}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-3 text-xs text-slate-200 hover:bg-white/10"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Refresh
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#050A14]/70 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-sm font-semibold text-white">
                        Linked Login Methods
                      </h3>
                      <span className="text-xs text-slate-400">
                        {linkedProviderIds.length} active
                      </span>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-200">
                          Google OAuth · {hasGoogle ? 'Connected' : 'Not linked'}
                        </span>
                        {hasGoogle ? (
                          <button
                            type="button"
                            disabled={submitting || linkedProviderIds.length <= 1 || !isOnline}
                            onClick={() => handleUnlink('google.com')}
                            className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-300 disabled:opacity-40"
                          >
                            <Unlink className="h-3 w-3" />
                            Unlink
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={submitting || !isOnline}
                            onClick={handleLinkGoogle}
                            className="inline-flex items-center gap-1 font-semibold text-[#F4D576] hover:underline disabled:opacity-40"
                          >
                            <Link2 className="h-3 w-3" />
                            Link Google
                          </button>
                        )}
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="text-slate-200">
                          Email &amp; Password · {hasPassword ? 'Connected' : 'Not linked'}
                        </span>
                        {hasPassword && (
                          <button
                            type="button"
                            disabled={submitting || linkedProviderIds.length <= 1 || !isOnline}
                            onClick={() => handleUnlink('password')}
                            className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-300 disabled:opacity-40"
                          >
                            <Unlink className="h-3 w-3" />
                            Unlink
                          </button>
                        )}
                      </div>

                      {!hasPassword && firebaseUser && (
                        <form onSubmit={handleLinkEmailPassword} className="pt-2 space-y-2">
                          <input
                            type="email"
                            value={linkEmail || profile.email}
                            onChange={(e) => setLinkEmail(e.target.value)}
                            placeholder="Account email"
                            className="w-full min-h-[38px] rounded-lg border border-white/15 bg-[#081226] px-2.5 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                          />
                          <div className="flex gap-2">
                            <input
                              type="password"
                              required
                              minLength={8}
                              value={linkPassword}
                              onChange={(e) => setLinkPassword(e.target.value)}
                              placeholder="New password (min 8 chars)"
                              className="flex-1 min-h-[38px] rounded-lg border border-white/15 bg-[#081226] px-2.5 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={submitting || !isOnline}
                              className="min-h-[38px] rounded-lg bg-[#D4AF37] px-3 text-xs font-semibold text-[#050A14] hover:bg-[#E7C667]"
                            >
                              Link
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                /* Built-In Server Mode Account Security & Change Password */
                <div className="rounded-xl border border-white/10 bg-[#050A14]/70 p-4 space-y-3 border-b pb-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                      <Lock className="h-4 w-4 text-[#D4AF37]" />
                      Account Security · Change Password
                    </h3>
                    <span className="text-xs font-medium text-emerald-300">
                      Built-In Server Session Active
                    </span>
                  </div>
                  <form
                    onSubmit={handleChangePassword}
                    className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end"
                  >
                    <label className="block text-xs text-slate-300">
                      Current Password
                      <input
                        type="password"
                        required
                        value={currentPw}
                        onChange={(e) => setCurrentPw(e.target.value)}
                        placeholder="Current password"
                        className="mt-1 w-full min-h-[40px] rounded-lg border border-white/15 bg-[#081226] px-3 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs text-slate-300">
                      New Password (min 8 chars)
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={nextPw}
                        onChange={(e) => setNextPw(e.target.value)}
                        placeholder="New password"
                        className="mt-1 w-full min-h-[40px] rounded-lg border border-white/15 bg-[#081226] px-3 text-xs text-white focus:border-[#D4AF37] focus:outline-none"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={submitting || !isOnline}
                      className="min-h-[40px] rounded-lg border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-4 text-xs font-semibold text-[#F4D576] hover:bg-[#D4AF37]/25 disabled:opacity-50"
                    >
                      {submitting ? 'Updating...' : 'Update Password'}
                    </button>
                  </form>
                </div>
              )}

              {profile.role === 'public_viewer' && profile.status === 'active' && (
                <form onSubmit={handleExistingUserRequest} className="space-y-4">
                  <h3 className="font-display text-base font-semibold text-white">
                    {t.requestAccess}
                  </h3>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-slate-300">
                      Requested Role
                      <select
                        value={requestedRole}
                        onChange={(e) =>
                          setRequestedRole(
                            e.target.value as Exclude<UserRole, 'admin' | 'public_viewer'>
                          )
                        }
                        className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                      >
                        <option value="franchise_owner">Franchise Owner</option>
                        <option value="auctioneer">Auctioneer</option>
                        <option value="scorer">Match Scorer</option>
                      </select>
                    </label>

                    {tournaments.length > 0 && (
                      <label className="block text-xs font-medium text-slate-300">
                        Tournament
                        <select
                          value={selectedTournamentId}
                          onChange={(e) => setSelectedTournamentId(e.target.value)}
                          className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                        >
                          {tournaments.map((tr) => (
                            <option key={tr.id} value={tr.id}>
                              {tr.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {requestedRole === 'scorer' && (
                      <label className="block text-xs font-medium text-slate-300">
                        Requested Scorer Tier
                        <select
                          value={requestedScorerTier}
                          onChange={(e) => setRequestedScorerTier(e.target.value as ScorerTier)}
                          className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                        >
                          <option value="scorer">Scorer (Ball-by-Ball)</option>
                          <option value="chief_scorer">Chief Scorer (Official Submission)</option>
                        </select>
                      </label>
                    )}

                    {requestedRole === 'franchise_owner' && (
                      <label className="block text-xs font-medium text-slate-300">
                        Franchise Name (or select below)
                        <input
                          type="text"
                          value={requestedFranchiseName}
                          onChange={(e) => setRequestedFranchiseName(e.target.value)}
                          placeholder="e.g. Brahmaputra Royals"
                          className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                        />
                      </label>
                    )}
                  </div>

                  {requestedRole === 'franchise_owner' && franchises.length > 0 && (
                    <label className="block text-xs font-medium text-slate-300">
                      Link to Registered Franchise (Optional)
                      <select
                        value={requestedFranchiseId}
                        onChange={(e) => setRequestedFranchiseId(e.target.value)}
                        className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                      >
                        <option value="">New or Unlisted Franchise</option>
                        {franchises.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name} ({f.shortCode})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label className="block text-xs font-medium text-slate-300">
                    Verification Notes for Admin
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Organization, franchise affiliation, or match assignment details"
                      className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#050A14] p-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={submitting || !isOnline}
                    className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition disabled:opacity-50"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {submitting ? 'Submitting Request...' : 'Submit Role Request'}
                  </button>
                </form>
              )}

              {myRequests.length > 0 && (
                <div className="space-y-2 border-t border-white/10 pt-4">
                  <h4 className="text-xs font-semibold text-slate-300">Your Access Requests</h4>
                  {myRequests.map((req) => (
                    <div
                      key={req.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs"
                    >
                      <span className="text-white font-medium">
                        {formatRoleLabel(req.requestedRole)}
                        {req.requestedFranchiseName ? ` · ${req.requestedFranchiseName}` : ''}
                      </span>
                      <span className="capitalize text-[#F4D576] font-semibold">
                        {req.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {isFirebaseMode ? (
                <>
                  {/* Primary Provider: Google Sign-In */}
                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={submitting || !isOnline}
                      onClick={() => handleGoogleSignIn(false)}
                      className="flex w-full min-h-[48px] items-center justify-center gap-3 rounded-xl border border-white/20 bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 shadow-lg transition hover:bg-slate-100 disabled:opacity-50"
                    >
                      <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                        />
                      </svg>
                      Continue with Google
                    </button>
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Requires Google Provider enabled in Firebase Console</span>
                      <button
                        type="button"
                        disabled={submitting || !isOnline}
                        onClick={() => handleGoogleSignIn(true)}
                        className="text-[#F4D576] hover:underline disabled:opacity-40"
                      >
                        Use Redirect Fallback
                      </button>
                    </div>
                  </div>

                  <div className="relative flex items-center py-1">
                    <div className="flex-grow border-t border-white/10" />
                    <span className="mx-3 text-[11px] font-medium text-slate-400">
                      or continue with email
                    </span>
                    <div className="flex-grow border-t border-white/10" />
                  </div>
                </>
              ) : (
                <div className="flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-100">
                  <Server className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <div>
                    <p className="font-semibold text-emerald-200">
                      PitchPro Server Authentication &amp; Live Database Ready
                    </p>
                    <p className="mt-0.5 text-emerald-200/80">
                      Sign in with Email &amp; Password or register for role approval directly.
                      External Google OAuth &amp; Magic Link activate automatically if Firebase
                      Console keys are added.
                    </p>
                  </div>
                </div>
              )}

              {/* Segmented Auth Mode Tabs */}
              <div className="inline-flex flex-wrap rounded-xl border border-white/10 bg-[#050A14] p-1 gap-1">
                {(isFirebaseMode
                  ? ([
                      ['signin', t.signIn],
                      ['magic_link', 'Email Magic Link'],
                      ['request_access', t.requestAccess],
                    ] as const)
                  : ([
                      ['signin', t.signIn],
                      ['request_access', t.requestAccess],
                    ] as const)
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setTab(key);
                      setError(null);
                    }}
                    className={`min-h-[40px] rounded-lg px-3.5 text-xs font-semibold transition whitespace-nowrap ${
                      tab === key
                        ? 'bg-[#D4AF37] text-[#050A14]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {displayError && (
                <ErrorBanner message={displayError} onDismiss={() => setError(null)} />
              )}
              {successMessage && (
                <div className="flex items-start gap-3 rounded-xl border border-emerald-500/35 bg-emerald-950/40 p-4 text-sm text-emerald-100">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                  <p>{successMessage}</p>
                </div>
              )}

              {tab === 'signin' && (
                <form onSubmit={handleSignIn} className="space-y-4">
                  <label className="block text-xs font-medium text-slate-300">
                    Email Address
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="official@tournament.org"
                      className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                    />
                  </label>

                  <label className="block text-xs font-medium text-slate-300">
                    Password
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                    />
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {isFirebaseMode ? (
                      <button
                        type="button"
                        disabled={submitting || !isOnline}
                        onClick={handlePasswordReset}
                        className="text-xs font-medium text-[#F4D576] hover:underline disabled:opacity-50"
                      >
                        {t.resetPassword}
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-400">
                        Forgot password? Ask Tournament Admin to issue a one-time setup link.
                      </span>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || !isOnline}
                    className="gold-metallic-btn inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition disabled:opacity-50"
                  >
                    <KeyRound className="h-4 w-4" />
                    {submitting ? 'Signing In...' : `${t.signIn} · PitchPro`}
                  </button>
                </form>
              )}

              {tab === 'magic_link' && isFirebaseMode && (
                <form onSubmit={handleSendMagicLink} className="space-y-4">
                  <p className="text-xs leading-relaxed text-slate-300">
                    Receive a one-time passwordless sign-in link in your inbox. Requires{' '}
                    <strong className="text-white">Email link (passwordless sign-in)</strong>{' '}
                    enabled under Firebase Authentication → Sign-in method → Email/Password.
                  </p>
                  <label className="block text-xs font-medium text-slate-300">
                    Email Address
                    <input
                      type="email"
                      required
                      value={magicEmail}
                      onChange={(e) => setMagicEmail(e.target.value)}
                      placeholder="official@tournament.org"
                      className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={submitting || !isOnline}
                    className="gold-metallic-btn inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition disabled:opacity-50"
                  >
                    <Sparkles className="h-4 w-4" />
                    {submitting ? 'Sending Link...' : 'Send Passwordless Magic Link'}
                  </button>
                </form>
              )}

              {tab === 'request_access' && (
                <form onSubmit={handleRegisterAndRequest} className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-slate-300">
                      Full Name
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Aarav Sharma"
                        className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs font-medium text-slate-300">
                      Email Address
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="owner@franchise.com"
                        className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-slate-300">
                      Password (min 8 chars)
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Create strong password"
                        className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                      />
                    </label>

                    <label className="block text-xs font-medium text-slate-300">
                      Requested Role (Requires Admin Approval)
                      <select
                        value={requestedRole}
                        onChange={(e) =>
                          setRequestedRole(
                            e.target.value as Exclude<UserRole, 'admin' | 'public_viewer'>
                          )
                        }
                        className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                      >
                        <option value="franchise_owner">Franchise Owner</option>
                        <option value="auctioneer">Auctioneer</option>
                        <option value="scorer">Match Scorer</option>
                      </select>
                    </label>
                  </div>

                  {requestedRole === 'franchise_owner' && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {tournaments.length > 0 && (
                        <label className="block text-xs font-medium text-slate-300">
                          Tournament
                          <select
                            value={selectedTournamentId}
                            onChange={(e) => setSelectedTournamentId(e.target.value)}
                            className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                          >
                            {tournaments.map((tr) => (
                              <option key={tr.id} value={tr.id}>
                                {tr.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label className="block text-xs font-medium text-slate-300">
                        Franchise Name
                        <input
                          type="text"
                          value={requestedFranchiseName}
                          onChange={(e) => setRequestedFranchiseName(e.target.value)}
                          placeholder="Existing or proposed franchise"
                          className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                        />
                      </label>
                    </div>
                  )}

                  {requestedRole === 'scorer' && (
                    <label className="block text-xs font-medium text-slate-300">
                      Scorer Permission Level
                      <select
                        value={requestedScorerTier}
                        onChange={(e) => setRequestedScorerTier(e.target.value as ScorerTier)}
                        className="mt-1.5 w-full min-h-[44px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                      >
                        <option value="scorer">Scorer (Ball-by-ball entry)</option>
                        <option value="chief_scorer">
                          Chief Scorer (Official match submission)
                        </option>
                      </select>
                    </label>
                  )}

                  <label className="block text-xs font-medium text-slate-300">
                    Notes for Admin Approval
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Identify your franchise team or official credentials"
                      className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#050A14] p-3 text-sm text-white focus:border-[#D4AF37] focus:outline-none"
                    />
                  </label>

                  <button
                    type="submit"
                    disabled={submitting || !isOnline}
                    className="gold-metallic-btn inline-flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition disabled:opacity-50"
                  >
                    <UserPlus className="h-4 w-4" />
                    {submitting ? 'Creating Request...' : 'Register & Submit Approval Request'}
                  </button>
                </form>
              )}
            </div>
          )}
        </GlassPanel>
      </div>
    </div>
  );
};
