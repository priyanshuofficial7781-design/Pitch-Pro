/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ClipboardList,
  Gavel,
  Globe,
  LogIn,
  LogOut,
  Radio,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useAuth } from '../../contexts/AuthContext';
import { useConnectionStatus } from '../../hooks/useConnectionStatus';
import { getTranslation, LANGUAGE_LABELS } from '../../i18n/translations';
import type { SupportedLanguage } from '../../types/pitchpro';
import {
  ConnectionSyncPill,
  OfflineIndicator,
  PWAInstallButton,
  formatRoleLabel,
} from '../ui/BroadcastPrimitives';
import { DeveloperCredit } from '../ui/DeveloperCredit';

const NAV_ITEMS = [
  { to: '/live', labelKey: 'livePortal', icon: Radio },
  { to: '/matches', labelKey: 'matchesHub', icon: Trophy },
  { to: '/admin', labelKey: 'adminPortal', icon: Shield },
  { to: '/franchise', labelKey: 'franchisePortal', icon: Users },
  { to: '/auctioneer', labelKey: 'auctioneerPortal', icon: Gavel },
  { to: '/scorer', labelKey: 'scorerPortal', icon: ClipboardList },
] as const;

export const AppShell: React.FC = () => {
  const { profile, signOut, language, setLanguage } = useAuth();
  const { isOnline, rtdbConnected, pendingCount } = useConnectionStatus();
  const navigate = useNavigate();
  const location = useLocation();
  const reducedMotion = useReducedMotion();
  const t = getTranslation(language);

  return (
    <div className="min-h-screen stadium-atmosphere text-slate-100 flex flex-col">
      {/* Top Broadcast Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.09] bg-[#040914]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:gap-8 lg:px-8">
          {/* Zone 1: Brand Wordmark */}
          <NavLink
            to="/live"
            className="flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#D4AF37]/40 bg-gradient-to-br from-[#14274E] to-[#060D1A] shadow-md">
              <img
                src="/icon.svg"
                alt="PitchPro crest"
                className="h-5 w-5"
                referrerPolicy="no-referrer"
              />
            </span>
            <span>
              Pitch<span className="gold-metallic-text">Pro</span>
            </span>
          </NavLink>

          {/* Zone 2: Primary Role Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-7 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `relative py-1 whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'text-[#F4D576]'
                      : 'text-slate-300 hover:text-white'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span>{t[item.labelKey]}</span>
                    {isActive && (
                      <span className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-gradient-to-r from-transparent via-[#F4D576] to-transparent" />
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </nav>

          {/* Zone 3: Language + Connection Sync + Auth CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex">
              <ConnectionSyncPill
                isOnline={isOnline}
                rtdbConnected={rtdbConnected}
                pendingCount={pendingCount}
                compact
              />
            </div>

            <label className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-2.5 min-h-[38px] text-xs text-slate-200 hover:border-[#D4AF37]/35 transition">
              <Globe className="h-3.5 w-3.5 text-[#D4AF37] shrink-0" />
              <span className="sr-only">Language</span>
              <select
                aria-label="Select Language"
                value={language}
                onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
                className="bg-transparent text-xs font-medium text-white focus:outline-none cursor-pointer"
              >
                <option value="en" className="bg-[#060D1A] text-white">
                  {LANGUAGE_LABELS.en}
                </option>
                <option value="hi" className="bg-[#060D1A] text-white">
                  {LANGUAGE_LABELS.hi}
                </option>
                <option value="as" className="bg-[#060D1A] text-white">
                  {LANGUAGE_LABELS.as}
                </option>
              </select>
            </label>

            <PWAInstallButton compact />

            {profile ? (
              <div className="flex items-center gap-2">
                <NavLink
                  to="/login"
                  className="hidden md:inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-slate-200 hover:border-[#D4AF37]/35 whitespace-nowrap max-w-[190px] truncate transition"
                  title="Manage account, email verification & linked providers"
                >
                  <span className="truncate font-medium">{profile.displayName}</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-[#F4D576] shrink-0">{formatRoleLabel(profile.role)}</span>
                </NavLink>
                <button
                  type="button"
                  onClick={() => signOut()}
                  aria-label={t.signOut}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-white/10 whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5 text-[#D4AF37]" />
                  <span className="hidden sm:inline">{t.signOut}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/login')}
                className="gold-metallic-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition whitespace-nowrap shrink-0"
              >
                <LogIn className="h-3.5 w-3.5" />
                {t.signIn}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Canvas with Smooth Route Transition */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 pb-24 sm:px-6 lg:px-8 lg:py-8 lg:pb-12">
        <motion.div
          key={location.pathname}
          initial={reducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        >
          <Outlet />
          <div className="lg:hidden mt-6">
            <DeveloperCredit />
          </div>
        </motion.div>
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="hidden lg:block border-t border-white/[0.07] bg-[#030711]/90">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between px-8 py-5 text-xs text-slate-400">
          <div className="flex items-center gap-3">
            <span className="font-display font-semibold text-slate-200">
              Pitch<span className="text-[#F4D576]">Pro</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{t.slogan}</span>
            <span aria-hidden="true">·</span>
            <span className="text-[#F4D576]">Made with Love by Priyanshu</span>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2.5">
              {(['en', 'hi', 'as'] as SupportedLanguage[]).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setLanguage(lang)}
                  className={`transition-colors ${
                    language === lang
                      ? 'font-semibold text-[#F4D576]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {LANGUAGE_LABELS[lang]}
                </button>
              ))}
            </div>
            <span aria-hidden="true">·</span>
            <span>Firebase Spark Ready</span>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-6 border-t border-white/10 bg-[#040914]/95 backdrop-blur-xl pb-safe lg:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex min-h-[54px] flex-col items-center justify-center gap-1 px-0.5 text-[10px] font-medium transition-colors ${
                  isActive ? 'text-[#F4D576]' : 'text-slate-400 hover:text-slate-200'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate max-w-full">{t[item.labelKey]}</span>
            </NavLink>
          );
        })}
      </nav>

      <OfflineIndicator />
    </div>
  );
};
