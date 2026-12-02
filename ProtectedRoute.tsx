/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Link } from 'react-router-dom';
import { Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getTranslation } from '../../i18n/translations';
import type { UserRole } from '../../types/pitchpro';
import {
  DashboardSkeleton,
  GlassPanel,
  formatRoleLabel,
} from '../ui/BroadcastPrimitives';

interface ProtectedRouteProps {
  allowedRoles: UserRole[];
  areaTitle: string;
  children: React.ReactNode;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  allowedRoles,
  areaTitle,
  children,
}) => {
  const { firebaseUser, profile, myRequests, loading, language } = useAuth();
  const t = getTranslation(language);

  if (loading) {
    return <DashboardSkeleton label={t.loading} />;
  }

  if (!firebaseUser || !profile) {
    return (
      <div className="mx-auto max-w-xl py-10">
        <GlassPanel accent="gold" className="p-6 sm:p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#D4AF37]/35 bg-[#D4AF37]/15 text-[#F4D576]">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="font-display text-2xl font-bold text-white">{t.authRequiredTitle}</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-300">
            {areaTitle} is restricted to authorized PitchPro personnel. Sign in with Google,
            Email/Password, or Magic Link, or submit an access request for Admin approval.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/login"
              className="gold-metallic-btn inline-flex min-h-[44px] items-center rounded-xl px-6 py-2.5 text-sm font-semibold transition"
            >
              {t.signIn} / {t.requestAccess}
            </Link>
            <Link
              to="/live"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
            >
              {t.livePortal}
            </Link>
          </div>
        </GlassPanel>
      </div>
    );
  }

  if (profile.status === 'suspended') {
    return (
      <div className="mx-auto max-w-xl py-10">
        <GlassPanel className="p-6 sm:p-8 text-center border-rose-500/35">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-rose-400/30 bg-rose-500/15 text-rose-300">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <h1 className="font-display text-xl font-bold text-white">Account Suspended</h1>
          <p className="mt-2 text-sm text-rose-200">{t.accountSuspendedNotice}</p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              to="/live"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
            >
              {t.livePortal}
            </Link>
          </div>
        </GlassPanel>
      </div>
    );
  }

  const hasRole = allowedRoles.includes(profile.role) && profile.status === 'active';

  if (!hasRole) {
    const pendingReq = myRequests.find((r) => r.status === 'pending');

    return (
      <div className="mx-auto max-w-2xl py-10">
        <GlassPanel accent="obsidian" className="p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/15 text-[#F4D576]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-white">
                Role Authorization Required for {areaTitle}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
                Signed in as <strong className="text-white">{profile.email}</strong> · Current
                Role: <strong className="text-[#F4D576]">{formatRoleLabel(profile.role)}</strong> ·
                Account Status: <strong className="text-white">{profile.status}</strong>
              </p>
              <p className="mt-3 text-sm text-slate-300">
                Required access: {allowedRoles.map((r) => formatRoleLabel(r)).join(' or ')}.
              </p>

              {pendingReq && (
                <div className="mt-4 rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/10 p-4 text-sm text-slate-200">
                  Your access request for{' '}
                  <strong className="text-[#F4D576]">
                    {formatRoleLabel(pendingReq.requestedRole)}
                  </strong>{' '}
                  is currently awaiting Admin approval.
                </div>
              )}

              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  to="/login"
                  className="gold-metallic-btn inline-flex min-h-[44px] items-center rounded-xl px-5 py-2.5 text-sm font-semibold transition"
                >
                  {t.requestAccess}
                </Link>
                <Link
                  to="/live"
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                >
                  {t.livePortal}
                </Link>
              </div>
            </div>
          </div>
        </GlassPanel>
      </div>
    );
  }

  return <>{children}</>;
};
