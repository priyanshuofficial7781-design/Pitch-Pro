/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { DeveloperCredit } from './DeveloperCredit';

interface SplashScreenProps {
  visible: boolean;
  statusLabel?: string;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  visible,
  statusLabel = 'Initializing broadcast workspace...',
}) => {
  const reducedMotion = useReducedMotion();

  if (!visible) return null;

  return (
    <motion.div
      initial={{ opacity: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 1.015 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden bg-[#050A14] px-6 text-center"
    >
      {/* Stadium Floodlight Beams */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 left-1/4 h-[420px] w-[420px] rounded-full bg-[#D4AF37]/10 blur-[120px] floodlight-glow"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 right-1/4 h-[380px] w-[380px] rounded-full bg-sky-500/10 blur-[120px] floodlight-glow"
      />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 pitch-grid-overlay opacity-40" />

      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 flex flex-col items-center"
      >
        <div className="relative flex h-24 w-24 items-center justify-center rounded-3xl border border-[#D4AF37]/45 bg-gradient-to-br from-[#132547] via-[#0B162C] to-[#050A14] shadow-2xl">
          <div
            aria-hidden="true"
            className="absolute -inset-2 rounded-[28px] border border-[#D4AF37]/20"
          />
          <img
            src="/icon.svg"
            alt="PitchPro Crest"
            className="h-14 w-14 object-contain"
            referrerPolicy="no-referrer"
          />
        </div>

        <h1 className="mt-6 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Pitch<span className="gold-metallic-text">Pro</span>
        </h1>
        <p className="mt-2 text-sm font-medium tracking-wide text-[#F3D37A]">
          Every Bid. Every Ball. Every Victory.
        </p>

        {/* Gold Progress Sweep Bar */}
        <div className="mt-7 h-1 w-48 overflow-hidden rounded-full bg-white/10">
          <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-transparent via-[#F3D37A] to-transparent shimmer-skeleton" />
        </div>

        <p className="mt-3 text-xs text-slate-400">{statusLabel}</p>
        <div className="mt-4">
          <DeveloperCredit />
        </div>
      </motion.div>
    </motion.div>
  );
};

