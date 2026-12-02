/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export interface OverChartPoint {
  overNumber: number;
  runs: number;
  wickets: number;
}

export const ManhattanOverChart: React.FC<{
  overs: OverChartPoint[];
  title?: string;
  accentColor?: string;
}> = ({ overs, title = 'Over-by-Over Scoring (Manhattan)', accentColor = '#D4AF37' }) => {
  if (overs.length === 0) return null;

  const maxRuns = Math.max(12, ...overs.map((o) => o.runs));

  return (
    <div className="rounded-xl border border-white/10 bg-[#050A14]/75 p-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <p className="text-xs font-semibold text-slate-200">{title}</p>
        <p className="text-[11px] text-slate-400 font-mono-tabular">
          Max {maxRuns} runs/over · Red dots = Wickets
        </p>
      </div>

      <div className="flex items-end gap-1.5 h-32 pt-4 overflow-x-auto pb-1">
        {overs.map((ov) => {
          const heightPct = Math.max(6, Math.round((ov.runs / maxRuns) * 100));
          return (
            <div
              key={ov.overNumber}
              className="flex flex-1 min-w-[20px] max-w-[36px] flex-col items-center justify-end h-full group"
              title={`Over ${ov.overNumber + 1}: ${ov.runs} runs${ov.wickets > 0 ? `, ${ov.wickets} wkt` : ''}`}
            >
              <span className="text-[10px] font-mono-tabular text-slate-400 mb-1 opacity-80 group-hover:text-white">
                {ov.runs}
              </span>
              <div className="relative w-full flex-1 flex items-end justify-center">
                <div
                  className="w-full rounded-t-md transition-all duration-300"
                  style={{
                    height: `${heightPct}%`,
                    background: `linear-gradient(180deg, ${accentColor} 0%, rgba(212, 175, 55, 0.25) 100%)`,
                    border: `1px solid ${accentColor}66`,
                  }}
                />
                {ov.wickets > 0 && (
                  <span
                    aria-label={`${ov.wickets} wicket(s)`}
                    className="absolute -top-1.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-[#050A14]"
                  />
                )}
              </div>
              <span className="mt-1.5 text-[10px] font-mono-tabular text-slate-400">
                {ov.overNumber + 1}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const RunComparisonWorm: React.FC<{
  series1: OverChartPoint[];
  series2: OverChartPoint[];
  team1Label: string;
  team2Label: string;
}> = ({ series1, series2, team1Label, team2Label }) => {
  if (series1.length === 0 && series2.length === 0) return null;

  const toCumulative = (pts: OverChartPoint[]) => {
    let sum = 0;
    return pts
      .slice()
      .sort((a, b) => a.overNumber - b.overNumber)
      .map((p) => {
        sum += p.runs;
        return { over: p.overNumber + 1, runs: sum };
      });
  };

  const c1 = toCumulative(series1);
  const c2 = toCumulative(series2);
  const maxOver = Math.max(1, ...c1.map((p) => p.over), ...c2.map((p) => p.over));
  const maxRuns = Math.max(20, ...c1.map((p) => p.runs), ...c2.map((p) => p.runs));

  const w = 440;
  const h = 140;
  const padX = 24;
  const padY = 16;

  const mapPoints = (pts: Array<{ over: number; runs: number }>) => {
    if (pts.length === 0) return '';
    const coords = [{ x: padX, y: h - padY }];
    for (const p of pts) {
      const x = padX + (p.over / maxOver) * (w - padX * 2);
      const y = h - padY - (p.runs / maxRuns) * (h - padY * 2);
      coords.push({ x, y });
    }
    return coords.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
  };

  const poly1 = mapPoints(c1);
  const poly2 = mapPoints(c2);

  return (
    <div className="rounded-xl border border-white/10 bg-[#050A14]/75 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <p className="text-xs font-semibold text-slate-200">Innings Run Progression Worm</p>
        <div className="flex items-center gap-4 text-[11px] text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-4 rounded-sm bg-[#F3D37A]" />
            {team1Label}
          </span>
          {c2.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-4 rounded-sm bg-sky-400" />
              {team2Label}
            </span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-36 overflow-visible"
        role="img"
        aria-label="Innings cumulative run progression chart"
      >
        {[0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = h - padY - ratio * (h - padY * 2);
          return (
            <g key={ratio}>
              <line
                x1={padX}
                y1={y}
                x2={w - padX}
                y2={y}
                stroke="rgba(255,255,255,0.07)"
                strokeDasharray="3 3"
              />
              <text
                x={2}
                y={y + 3}
                fill="#94a3b8"
                fontSize="9"
                fontFamily="JetBrains Mono, monospace"
              >
                {Math.round(maxRuns * ratio)}
              </text>
            </g>
          );
        })}
        {poly1 && (
          <polyline
            fill="none"
            stroke="#F3D37A"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={poly1}
          />
        )}
        {poly2 && (
          <polyline
            fill="none"
            stroke="#38BDF8"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={poly2}
          />
        )}
      </svg>
    </div>
  );
};

export const PurseAllocationChart: React.FC<{
  items: Array<{ label: string; sublabel?: string; spent: number; remaining: number; cap: number }>;
  formatVal: (v: number) => string;
}> = ({ items, formatVal }) => {
  if (items.length === 0) return null;

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const safeCap = Math.max(1, item.cap);
        const spentPct = Math.min(100, Math.round((item.spent / safeCap) * 100));
        return (
          <div key={item.label} className="space-y-1.5">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="font-semibold text-white truncate">
                {item.label}
                {item.sublabel ? (
                  <span className="ml-1.5 font-normal text-slate-400">· {item.sublabel}</span>
                ) : null}
              </span>
              <span className="font-mono-tabular text-slate-300 shrink-0">
                <strong className="text-[#F3D37A]">{formatVal(item.remaining)}</strong> left ·{' '}
                {spentPct}% used
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/8">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#B48A1E] via-[#D4AF37] to-[#F3D37A] transition-all duration-500"
                style={{ width: `${spentPct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const HorizontalLeaderboardBars: React.FC<{
  title: string;
  rows: Array<{ label: string; sublabel?: string; value: number; unit: string }>;
  barColor?: string;
}> = ({ title, rows, barColor = '#D4AF37' }) => {
  if (rows.length === 0) return null;
  const maxVal = Math.max(1, ...rows.map((r) => r.value));

  return (
    <div className="space-y-3">
      <h4 className="font-display text-sm font-semibold text-white">{title}</h4>
      <div className="space-y-2.5">
        {rows.map((row, idx) => {
          const pct = Math.max(4, Math.round((row.value / maxVal) * 100));
          return (
            <div key={`${row.label}-${idx}`} className="space-y-1">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="text-slate-200 truncate">
                  <span className="font-mono-tabular text-slate-400 mr-2">{idx + 1}.</span>
                  <strong className="text-white">{row.label}</strong>
                  {row.sublabel ? <span className="text-slate-400"> · {row.sublabel}</span> : null}
                </span>
                <span className="font-mono-tabular font-semibold text-[#F4D576] shrink-0">
                  {row.value} {row.unit}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/8">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${pct}%`, backgroundColor: barColor }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
