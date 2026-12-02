/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Download,
  Inbox,
  Loader2,
  RefreshCw,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { isFirebaseConfigured } from '../../lib/firebase';

export type SyncSaveState =
  | 'idle'
  | 'saving'
  | 'saved'
  | 'syncing'
  | 'offline_draft'
  | 'conflict'
  | 'failed';

export const GlassPanel: React.FC<{
  children: React.ReactNode;
  className?: string;
  accent?: 'none' | 'gold' | 'obsidian';
}> = ({ children, className = '', accent = 'none' }) => {
  const surfaceClass =
    accent === 'gold'
      ? 'broadcast-glass-gold'
      : accent === 'obsidian'
        ? 'broadcast-glass-obsidian'
        : 'broadcast-glass';
  return <section className={`rounded-2xl ${surfaceClass} ${className}`}>{children}</section>;
};

export const AnimatedNumber: React.FC<{
  value: number;
  formatter?: (val: number) => string;
  className?: string;
}> = ({ value, formatter, className = '' }) => {
  const reducedMotion = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    if (reducedMotion || prevRef.current === value) {
      prevRef.current = value;
      setDisplayValue(value);
      return;
    }

    const startVal = prevRef.current;
    const diff = value - startVal;
    const duration = 260;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(Math.round(startVal + diff * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevRef.current = value;
        setDisplayValue(value);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, reducedMotion]);

  const text = formatter ? formatter(displayValue) : displayValue.toLocaleString();
  return <span className={`font-mono-tabular ${className}`}>{text}</span>;
};

export const RoleHeroBanner: React.FC<{
  kicker: string;
  title: string;
  subtitle: string;
  imageSrc: string;
  imageAlt: string;
  rightSlot?: React.ReactNode;
  compact?: boolean;
}> = ({ kicker, title, subtitle, imageSrc, imageAlt, rightSlot, compact = false }) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <section className="relative overflow-hidden rounded-2xl border border-[#D4AF37]/25 bg-[#071124] shadow-2xl">
      {!imgFailed && (
        <img
          src={imageSrc}
          alt={imageAlt}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 h-full w-full object-cover opacity-30 transition-transform duration-700"
        />
      )}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#040914] via-[#061022]/90 to-[#061022]/60"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 right-10 h-56 w-56 rounded-full bg-[#D4AF37]/15 blur-3xl"
      />

      <div
        className={`relative z-10 flex flex-col gap-5 ${
          compact ? 'p-5 sm:p-6' : 'p-6 sm:p-8'
        } lg:flex-row lg:items-end lg:justify-between`}
      >
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-wider text-[#F4D576]">{kicker}</p>
          <h1
            className={`mt-1.5 font-display font-bold tracking-tight text-white text-balance ${
              compact ? 'text-2xl sm:text-3xl' : 'text-3xl sm:text-4xl'
            }`}
          >
            {title}
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-300">{subtitle}</p>
        </div>
        {rightSlot && <div className="shrink-0">{rightSlot}</div>}
      </div>
    </section>
  );
};

export const LoadingSkeleton: React.FC<{ rows?: number; label?: string }> = ({
  rows = 4,
  label = 'Loading broadcast data...',
}) => (
  <div className="space-y-3" role="status" aria-label={label}>
    {Array.from({ length: rows }).map((_, i) => (
      <div
        key={i}
        className="h-12 w-full rounded-xl border border-white/[0.06] shimmer-skeleton"
      />
    ))}
  </div>
);

export const DashboardSkeleton: React.FC<{ label?: string }> = ({
  label = 'Loading workspace...',
}) => (
  <div className="space-y-6" role="status" aria-label={label}>
    <div className="h-44 w-full rounded-2xl border border-white/[0.08] shimmer-skeleton" />
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {Array.from({ length: 4 }).map((_, idx) => (
        <div
          key={idx}
          className="h-24 rounded-2xl border border-white/[0.07] shimmer-skeleton"
        />
      ))}
    </div>
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="h-72 rounded-2xl border border-white/[0.07] shimmer-skeleton lg:col-span-7" />
      <div className="h-72 rounded-2xl border border-white/[0.07] shimmer-skeleton lg:col-span-5" />
    </div>
  </div>
);

export const AuctionSpotlightSkeleton: React.FC = () => (
  <div
    className="grid grid-cols-1 gap-6 lg:grid-cols-12"
    role="status"
    aria-label="Loading player auction spotlight..."
  >
    <div className="h-80 rounded-2xl border border-[#D4AF37]/20 shimmer-skeleton lg:col-span-8" />
    <div className="h-80 rounded-2xl border border-white/10 shimmer-skeleton lg:col-span-4" />
  </div>
);

export const MatchCentreSkeleton: React.FC = () => (
  <div
    className="space-y-4"
    role="status"
    aria-label="Loading match scorecard..."
  >
    <div className="h-36 rounded-2xl border border-[#D4AF37]/20 shimmer-skeleton" />
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className="h-52 rounded-2xl border border-white/10 shimmer-skeleton" />
      <div className="h-52 rounded-2xl border border-white/10 shimmer-skeleton" />
    </div>
  </div>
);

export const AutoSaveStatusBadge: React.FC<{
  state: SyncSaveState;
  lastSavedAt?: number | null;
  detail?: string | null;
  onRetry?: () => void;
}> = ({ state, lastSavedAt, detail, onRetry }) => {
  if (state === 'idle' && !detail) return null;

  const timeStr = lastSavedAt
    ? new Date(lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '';

  if (state === 'saving' || state === 'syncing') {
    return (
      <div
        role="status"
        className="inline-flex items-center gap-2 rounded-lg border border-[#D4AF37]/30 bg-[#D4AF37]/10 px-3 py-1.5 text-xs font-medium text-[#F4D576]"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>{state === 'syncing' ? 'Syncing with Firebase...' : 'Saving changes...'}</span>
      </div>
    );
  }

  if (state === 'offline_draft') {
    return (
      <div
        role="status"
        className="inline-flex items-center gap-2 rounded-lg border border-amber-400/35 bg-amber-950/50 px-3 py-1.5 text-xs font-medium text-amber-200"
      >
        <CloudOff className="h-3.5 w-3.5 shrink-0" />
        <span>{detail || 'Offline · Draft preserved locally (not synced to server)'}</span>
      </div>
    );
  }

  if (state === 'conflict' || state === 'failed') {
    return (
      <div
        role="alert"
        className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-rose-400/40 bg-rose-950/50 px-3 py-1.5 text-xs font-medium text-rose-200"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-300" />
        <span>
          {detail || (state === 'conflict' ? 'Server has newer version' : 'Save failed')}
        </span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="ml-1 inline-flex items-center gap-1 rounded border border-rose-300/30 bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-500/30"
          >
            <RefreshCw className="h-3 w-3" />
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      role="status"
      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-950/35 px-3 py-1.5 text-xs font-medium text-emerald-200"
    >
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
      <span>
        {detail || `Saved${timeStr ? ` · ${timeStr}` : ''}`}
      </span>
    </div>
  );
};

export const ConnectionSyncPill: React.FC<{
  isOnline: boolean;
  rtdbConnected: boolean;
  pendingCount: number;
  compact?: boolean;
}> = ({ isOnline, rtdbConnected, pendingCount, compact = false }) => {
  if (!isOnline) {
    return (
      <span
        role="status"
        title="Device offline — drafts saved locally until reconnect"
        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-950/50 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 whitespace-nowrap shrink-0"
      >
        <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-300" />
        <span>{compact ? 'Offline' : `Offline${pendingCount > 0 ? ` · ${pendingCount} local` : ''}`}</span>
      </span>
    );
  }

  if (!rtdbConnected) {
    return (
      <span
        role="status"
        title="Reconnecting to PitchPro real-time stream"
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-2.5 py-1.5 text-[11px] font-medium text-[#F4D576] whitespace-nowrap shrink-0"
      >
        <Loader2 className="h-3 w-3 animate-spin shrink-0" />
        <span>{compact ? 'Syncing' : 'Connecting...'}</span>
      </span>
    );
  }

  return (
    <span
      role="status"
      title={
        isFirebaseConfigured
          ? 'Connected to Firebase Realtime Database'
          : 'Connected to PitchPro Server Real-Time Sync'
      }
      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-950/30 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 whitespace-nowrap shrink-0"
    >
      <Wifi className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
      <span>{compact ? 'Live Sync' : pendingCount > 0 ? `Syncing ${pendingCount}` : 'Live Sync'}</span>
    </span>
  );
};

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ icon, title, description, actionLabel, onAction }) => (
  <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.02] px-6 py-12 text-center">
    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/12 text-[#F4D576]">
      {icon ?? <Inbox className="h-5 w-5" />}
    </div>
    <h3 className="font-display text-lg font-semibold text-white">{title}</h3>
    <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-300">{description}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="gold-metallic-btn mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl px-5 py-2.5 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D4AF37]"
      >
        {actionLabel}
      </button>
    )}
  </div>
);

export const ErrorBanner: React.FC<{
  title?: string;
  message: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}> = ({ title = 'Unable to complete operation', message, onRetry, onDismiss }) => (
  <div
    role="alert"
    className="flex flex-col gap-3 rounded-xl border border-rose-500/35 bg-rose-950/45 px-4 py-3.5 text-sm text-rose-100 backdrop-blur-md sm:flex-row sm:items-center sm:justify-between"
  >
    <div className="flex items-start gap-3">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
      <div>
        <p className="font-semibold text-white">{title}</p>
        <p className="mt-0.5 text-rose-200/90">{message}</p>
      </div>
    </div>
    <div className="flex items-center gap-2 shrink-0">
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500/25"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      )}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-rose-200 hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  </div>
);

export const FirebaseSetupNotice: React.FC = () => null;

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-3.5 py-2 text-xs font-semibold text-[#F4D576] transition hover:bg-[#D4AF37]/25 whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        {compact ? 'Install' : 'Install App'}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10 whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5 text-[#D4AF37]" />
          Install iOS
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
            <div className="broadcast-glass-gold w-full max-w-sm rounded-2xl p-6">
              <h3 className="font-display text-lg font-semibold text-white">
                Install PitchPro on iOS
              </h3>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                1. Tap the <strong className="text-white">Share</strong> button in Safari&apos;s
                toolbar.
                <br />
                2. Scroll down and select{' '}
                <strong className="text-white">Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="gold-metallic-btn mt-5 w-full min-h-[44px] rounded-xl text-sm font-semibold transition"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  let msg =
    'Offline Mode — Read-only cached view. Live bids & scoring cannot sync until connected.';
  try {
    const stored =
      typeof window !== 'undefined' ? window.localStorage.getItem('pitchpro_language') : null;
    if (stored === 'hi') {
      msg = 'ऑफ़लाइन मोड — केवल कैश्ड डेटा। बदलाव सिंक करने के लिए इंटरनेट आवश्यक है।';
    } else if (stored === 'as') {
      msg = 'অফলাইন ম’ড — কেৱল সংৰক্ষিত দৃশ্য। পৰিৱৰ্তন ছিংক কৰিবলৈ ইণ্টাৰনেট প্ৰয়োজন।';
    }
  } catch {
    // Ignore
  }

  return (
    <div
      role="status"
      className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-950/90 px-3.5 py-2 text-xs font-medium text-amber-100 shadow-lg backdrop-blur-md lg:bottom-5"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-300" />
      <span>{msg}</span>
    </div>
  );
};

export function formatCurrency(amount: number, currencyCode = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currencyCode,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currencyCode} ${amount.toLocaleString()}`;
  }
}

export function formatRoleLabel(role: string): string {
  return role
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
