/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export const DeveloperCredit: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`text-center font-display text-xs tracking-wide text-slate-400 py-2.5 ${className}`}>
    Made with Love by <span className="font-semibold text-[#F4D576]">Priyanshu</span>
  </div>
);
