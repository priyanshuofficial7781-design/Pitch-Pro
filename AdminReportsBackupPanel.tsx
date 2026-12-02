/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Archive,
  Award,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  downloadTextFile,
  toCsv,
  validateBackupPayload,
  type BackupValidationReport,
} from '../../domain/backupAndExport';
import {
  applyAdminPointsNrrCorrection,
  archiveTournamentSnapshot,
  deleteTournamentSafely,
  exportTournamentBackup,
  restoreTournamentFromBackup,
} from '../../services/rtdb';
import type {
  AuditLogEntry,
  BackupMeta,
  Franchise,
  Match,
  Player,
  PlayerTournamentStats,
  PointsTableRow,
  PurchaseRecord,
  Tournament,
  UserProfile,
} from '../../types/pitchpro';
import { EmptyState, GlassPanel, formatCurrency } from '../ui/BroadcastPrimitives';
import { PurseAllocationChart } from '../ui/PremiumCharts';

interface Props {
  tournament: Tournament;
  franchises: Franchise[];
  players: Player[];
  matches: Match[];
  purchases: PurchaseRecord[];
  pointsRows: PointsTableRow[];
  playerStats: PlayerTournamentStats[];
  backupMeta: BackupMeta | null;
  auditLogs: AuditLogEntry[];
  profile: UserProfile;
  busy: boolean;
  runAction: (fn: () => Promise<void>, successMessage?: string) => Promise<void>;
}

export const AdminReportsBackupPanel: React.FC<Props> = ({
  tournament,
  franchises,
  players,
  matches,
  purchases,
  pointsRows,
  playerStats,
  backupMeta,
  auditLogs,
  profile,
  busy,
  runAction,
}) => {
  const currency = tournament.config.currencyCode;
  const franchiseMap = useMemo(() => new Map(franchises.map((f) => [f.id, f])), [franchises]);
  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

  const [conflictMode, setConflictMode] = useState<'skip_existing' | 'overwrite'>('skip_existing');
  const [restorePreview, setRestorePreview] = useState<BackupValidationReport | null>(null);
  const [restoreRawJson, setRestoreRawJson] = useState<unknown>(null);

  // Points/NRR Manual Correction state
  const [corrFranchiseId, setCorrFranchiseId] = useState(franchises[0]?.id ?? '');
  const [corrPoints, setCorrPoints] = useState(0);
  const [corrNrr, setCorrNrr] = useState(0);
  const [corrReason, setCorrReason] = useState('');
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [confirmNameInput, setConfirmNameInput] = useState('');

  const sortedStats = useMemo(
    () => [...playerStats].sort((a, b) => b.mvpPoints - a.mvpPoints),
    [playerStats]
  );

  const exportCsvReport = (
    kind:
      | 'purchases'
      | 'squads'
      | 'purse'
      | 'unsold'
      | 'stats'
      | 'points'
      | 'scorecards'
      | 'awards'
  ) => {
    const slug = tournament.shortName.toLowerCase();
    if (kind === 'purchases') {
      const csv = toCsv(
        ['PurchaseID', 'Player', 'Franchise', 'Type', 'Price', 'Round', 'Status'],
        purchases.map((p) => [
          p.id,
          p.playerName,
          franchiseMap.get(p.franchiseId)?.shortCode ?? p.franchiseId,
          p.acquisitionType,
          p.price,
          p.roundNumber,
          p.status,
        ])
      );
      downloadTextFile(`${slug}-auction-purchases.csv`, csv, 'text/csv;charset=utf-8');
    } else if (kind === 'squads') {
      const csv = toCsv(
        ['PlayerCode', 'Player', 'Role', 'Franchise', 'Status', 'Price'],
        players
          .filter((p) => p.soldToFranchiseId)
          .map((p) => [
            p.playerCode ?? p.id,
            p.fullName,
            p.role,
            franchiseMap.get(p.soldToFranchiseId!)?.shortCode ?? p.soldToFranchiseId,
            p.auctionStatus,
            p.soldPrice ?? 0,
          ])
      );
      downloadTextFile(`${slug}-franchise-squads.csv`, csv, 'text/csv;charset=utf-8');
    } else if (kind === 'purse') {
      const csv = toCsv(
        ['Franchise', 'ShortCode', 'TotalPurse', 'RemainingPurse', 'Spent'],
        franchises.map((f) => [
          f.name,
          f.shortCode,
          f.purseTotal,
          f.purseRemaining,
          f.purseTotal - f.purseRemaining,
        ])
      );
      downloadTextFile(`${slug}-remaining-purse.csv`, csv, 'text/csv;charset=utf-8');
    } else if (kind === 'unsold') {
      const csv = toCsv(
        ['PlayerCode', 'Player', 'Role', 'Nationality', 'BasePrice', 'Round'],
        players
          .filter((p) => p.auctionStatus === 'unsold')
          .map((p) => [p.playerCode ?? p.id, p.fullName, p.role, p.nationality, p.basePrice, p.auctionRound ?? 1])
      );
      downloadTextFile(`${slug}-unsold-players.csv`, csv, 'text/csv;charset=utf-8');
    } else if (kind === 'stats') {
      const csv = toCsv(
        ['Player', 'Matches', 'Runs', 'BatAvg', 'StrikeRate', 'Wickets', 'Economy', 'MVPPoints', 'SuperOverRuns', 'SuperOverWickets'],
        sortedStats.map((st) => [
          playerMap.get(st.playerId)?.fullName ?? st.playerId,
          st.matches,
          st.runs,
          st.battingAverage,
          st.strikeRate,
          st.wickets,
          st.economyRate,
          st.mvpPoints,
          st.superOver.runs,
          st.superOver.wickets,
        ])
      );
      downloadTextFile(`${slug}-player-statistics.csv`, csv, 'text/csv;charset=utf-8');
    } else if (kind === 'points') {
      const csv = toCsv(
        ['Franchise', 'Played', 'Won', 'Lost', 'Tied', 'NoResult', 'Points', 'NRR'],
        pointsRows.map((r) => [
          franchiseMap.get(r.franchiseId)?.name ?? r.franchiseId,
          r.played,
          r.won,
          r.lost,
          r.tied,
          r.noResult,
          r.points,
          r.netRunRate,
        ])
      );
      downloadTextFile(`${slug}-points-table-nrr.csv`, csv, 'text/csv;charset=utf-8');
    } else if (kind === 'scorecards') {
      const csv = toCsv(
        ['MatchNumber', 'Stage', 'Home', 'Away', 'Status', 'Winner', 'ResultSummary'],
        matches.map((m) => [
          m.matchNumber,
          m.stage,
          franchiseMap.get(m.homeFranchiseId)?.shortCode ?? m.homeFranchiseId,
          franchiseMap.get(m.awayFranchiseId)?.shortCode ?? m.awayFranchiseId,
          m.status,
          m.winnerFranchiseId ? (franchiseMap.get(m.winnerFranchiseId)?.shortCode ?? m.winnerFranchiseId) : '',
          m.resultSummary ?? '',
        ])
      );
      downloadTextFile(`${slug}-match-results-scorecards.csv`, csv, 'text/csv;charset=utf-8');
    } else {
      const bestBat = [...sortedStats].sort((a, b) => b.runs - a.runs)[0];
      const bestBowl = [...sortedStats].sort((a, b) => b.wickets - a.wickets)[0];
      const mvp = sortedStats[0];
      const csv = toCsv(
        ['Award', 'Player', 'Metric'],
        [
          ['Tournament MVP', mvp ? playerMap.get(mvp.playerId)?.fullName ?? mvp.playerId : '-', mvp?.mvpPoints ?? 0],
          ['Most Runs', bestBat ? playerMap.get(bestBat.playerId)?.fullName ?? bestBat.playerId : '-', bestBat?.runs ?? 0],
          ['Most Wickets', bestBowl ? playerMap.get(bestBowl.playerId)?.fullName ?? bestBowl.playerId : '-', bestBowl?.wickets ?? 0],
        ]
      );
      downloadTextFile(`${slug}-awards.csv`, csv, 'text/csv;charset=utf-8');
    }
  };

  const handleJsonExport = () => {
    void runAction(async () => {
      const payload = await exportTournamentBackup(tournament.id, profile);
      downloadTextFile(
        `pitchpro-${tournament.shortName.toLowerCase()}-backup-v2.json`,
        JSON.stringify(payload, null, 2),
        'application/json'
      );
    }, 'Validated tournament JSON backup exported (private contacts excluded).');
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      setRestoreRawJson(parsed);
      setRestorePreview(validateBackupPayload(parsed));
    } catch {
      setRestorePreview({
        valid: false,
        errors: ['Selected file is not valid JSON.'],
        warnings: [],
        counts: { franchises: 0, players: 0, matches: 0, purchases: 0 },
        payload: null,
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Reports & CSV/JSON Exports */}
      <GlassPanel accent="gold" className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-[#D4AF37]" />
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Tournament Reports &amp; Permission-Safe Exports
              </h2>
              <p className="text-xs text-slate-300">
                CSV &amp; JSON exports automatically exclude Admin-only player contact PII and user
                credentials.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleJsonExport}
            className="gold-metallic-btn inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-semibold"
          >
            <Download className="h-4 w-4" /> Full JSON Backup
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {(
            [
              ['purchases', 'Auction Purchases CSV'],
              ['squads', 'Franchise Squads CSV'],
              ['purse', 'Remaining Purse CSV'],
              ['unsold', 'Unsold Players CSV'],
              ['stats', 'Player Statistics CSV'],
              ['scorecards', 'Match Scorecards CSV'],
              ['points', 'Points & NRR CSV'],
              ['awards', 'MVP & Awards CSV'],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              onClick={() => exportCsvReport(kind)}
              className="min-h-[42px] rounded-xl border border-white/15 bg-white/[0.04] px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              {label}
            </button>
          ))}
        </div>
      </GlassPanel>

      {/* Validated Restore & Backup Status */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <GlassPanel accent="obsidian" className="lg:col-span-6 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Database className="h-5 w-5 text-[#D4AF37]" />
            <h2 className="font-display text-lg font-semibold text-white">
              Backup Status, Restore &amp; Archive
            </h2>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#060D1A]/70 p-4 text-xs space-y-1.5 text-slate-300">
            <p>
              Last Export:{' '}
              <strong className="text-white">
                {backupMeta?.lastExportAt
                  ? `${new Date(backupMeta.lastExportAt).toLocaleString()} (${backupMeta.lastExportByEmail ?? 'Admin'})`
                  : 'Never exported'}
              </strong>
            </p>
            <p>
              Last Restore:{' '}
              <strong className="text-white">
                {backupMeta?.lastRestoreAt
                  ? `${new Date(backupMeta.lastRestoreAt).toLocaleString()} (${backupMeta.lastRestoreByEmail ?? 'Admin'})`
                  : 'Never restored'}
              </strong>
            </p>
            <p className="text-amber-200/90 pt-1">
              Firebase Spark does not include Firebase&apos;s paid automated backup service. Use
              manual JSON exports above or configure the documented off-site GitHub Actions workflow
              with repository secrets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={conflictMode}
              onChange={(e) => setConflictMode(e.target.value as 'skip_existing' | 'overwrite')}
              className="min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
            >
              <option value="skip_existing">Conflict: Reject if Tournament Exists</option>
              <option value="overwrite">Conflict: Overwrite Existing Tournament</option>
            </select>

            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-semibold text-white hover:bg-white/10">
              <Upload className="h-3.5 w-3.5 text-[#D4AF37]" />
              Validate JSON Backup
              <input
                type="file"
                accept="application/json,.json"
                onChange={handleRestoreFileChange}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () =>
                    archiveTournamentSnapshot({
                      tournament,
                      franchisesCount: franchises.length,
                      playersCount: players.length,
                      matchesCount: matches.length,
                      winnerFranchiseId: pointsRows[0]?.franchiseId ?? null,
                      actor: profile,
                    }),
                  `Archived ${tournament.name} snapshot.`
                )
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10"
            >
              <Archive className="h-3.5 w-3.5 text-[#D4AF37]" /> Archive Tournament
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setShowDeleteModal(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete Tournament
            </button>
          </div>

      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
          <div className="w-full max-w-md rounded-3xl border border-rose-500/40 bg-[#060D1A] p-6 shadow-2xl space-y-4">
            <h3 className="font-display text-lg font-bold text-rose-400">Permanently Delete Tournament?</h3>
            <p className="text-xs text-slate-300">
              This will permanently delete tournament <strong className="text-white">{tournament.name}</strong>, along with all associated franchises, players, matches, auctions, and scoring records. This action cannot be undone.
            </p>
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              Recommended: Use <strong className="text-white">Archive Tournament</strong> first to preserve an archived snapshot before deletion.
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Type tournament name <span className="text-rose-400 font-semibold">{tournament.name}</span> to confirm:
              </label>
              <input
                type="text"
                placeholder={tournament.name}
                value={confirmNameInput}
                onChange={(e) => setConfirmNameInput(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-rose-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                className="rounded-xl border border-white/15 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmNameInput !== tournament.name || busy}
                onClick={async () => {
                  await runAction(
                    () => deleteTournamentSafely(tournament.id, tournament.name, profile),
                    `Permanently deleted tournament ${tournament.name}`
                  );
                  setShowDeleteModal(false);
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

          {restorePreview && (
            <div
              className={`rounded-xl border p-4 text-xs space-y-2 ${
                restorePreview.valid
                  ? 'border-emerald-500/35 bg-emerald-950/25 text-emerald-100'
                  : 'border-rose-500/35 bg-rose-950/25 text-rose-100'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4" />
                {restorePreview.valid
                  ? `Backup Validated: ${restorePreview.counts.franchises} franchises, ${restorePreview.counts.players} players, ${restorePreview.counts.matches} matches`
                  : 'Validation Failed'}
              </div>
              {restorePreview.errors.map((err, i) => (
                <p key={i} className="text-rose-200">
                  • {err}
                </p>
              ))}
              {restorePreview.warnings.map((w, i) => (
                <p key={i} className="text-amber-200">
                  • {w}
                </p>
              ))}
              {restorePreview.valid && restorePreview.payload && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () =>
                        restoreTournamentFromBackup({
                          rawPayload: restoreRawJson,
                          conflictMode,
                          actor: profile,
                        }).then(() => setRestorePreview(null)),
                      'Restored tournament backup cleanly.'
                    )
                  }
                  className="mt-2 min-h-[38px] rounded-lg bg-[#D4AF37] px-4 font-semibold text-[#060D1A]"
                >
                  Confirm Validated Restore
                </button>
              )}
            </div>
          )}
        </GlassPanel>

        {/* Admin-Audited Points / NRR Correction & Off-Site Integration Blueprint */}
        <GlassPanel accent="obsidian" className="lg:col-span-6 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-[#D4AF37]" />
            <h2 className="font-display text-lg font-semibold text-white">
              Audited Points &amp; NRR Correction
            </h2>
          </div>
          <p className="text-xs text-slate-300">
            Points and NRR are automatically computed from verified scorecards. Manual overrides
            require an Admin audit reason.
          </p>

          {pointsRows.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                value={corrFranchiseId || pointsRows[0]?.franchiseId || ''}
                onChange={(e) => setCorrFranchiseId(e.target.value)}
                className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
              >
                {pointsRows.map((r) => (
                  <option key={r.franchiseId} value={r.franchiseId}>
                    {franchiseMap.get(r.franchiseId)?.shortCode ?? r.franchiseId} (Pts {r.points})
                  </option>
                ))}
              </select>
              <input
                type="number"
                value={corrPoints}
                onChange={(e) => setCorrPoints(Number(e.target.value))}
                placeholder="Points"
                className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white font-mono-tabular"
              />
              <input
                type="number"
                step="0.001"
                value={corrNrr}
                onChange={(e) => setCorrNrr(Number(e.target.value))}
                placeholder="NRR"
                className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white font-mono-tabular"
              />
              <input
                type="text"
                value={corrReason}
                onChange={(e) => setCorrReason(e.target.value)}
                placeholder="Mandatory audit reason (e.g. code of conduct penalty)"
                className="sm:col-span-2 min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const row = pointsRows.find(
                    (r) => r.franchiseId === (corrFranchiseId || pointsRows[0]?.franchiseId)
                  );
                  if (!row) return;
                  void runAction(
                    () =>
                      applyAdminPointsNrrCorrection(
                        tournament.id,
                        row,
                        { points: corrPoints, netRunRate: corrNrr },
                        corrReason,
                        profile
                      ),
                    'Applied audited standings adjustment.'
                  );
                }}
                className="min-h-[38px] rounded-xl border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-3 text-xs font-semibold text-[#F2CF66]"
              >
                Apply Adjustment
              </button>
            </div>
          )}

          <div className="rounded-xl border border-white/10 bg-[#060D1A]/70 p-4 text-xs text-slate-300 space-y-1.5">
            <p className="font-semibold text-white">
              Off-Site Encrypted Backup Architecture Blueprint (Not Active Until Configured)
            </p>
            <p>
              To achieve free independent disaster recovery outside Firebase Spark, schedule a
              private GitHub Actions workflow using repository Secrets (never frontend code) to
              fetch public/admin snapshots, encrypt with <code className="text-[#F2CF66]">age</code> or{' '}
              <code className="text-[#F2CF66]">gpg --symmetric</code>, commit to a private repo, and
              verify restoration into a staging project.
            </p>
          </div>
        </GlassPanel>
      </div>

      {/* Audit Trail */}
      <GlassPanel accent="obsidian" className="p-6">
        <h2 className="font-display text-lg font-semibold text-white">
          Immutable Admin Audit Trail ({auditLogs.length})
        </h2>
        <div className="mt-4">
          {auditLogs.length === 0 ? (
            <EmptyState
              title="No Audit Events Yet"
              description="Actions taken by authenticated officials will be logged here."
            />
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-col gap-1 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <span className="font-semibold text-[#F4D576]">{log.action}</span>
                    <span className="mx-2 text-slate-500">·</span>
                    <span className="text-white">{log.summary}</span>
                    {log.reason && (
                      <span className="ml-2 text-amber-200">(Reason: {log.reason})</span>
                    )}
                  </div>
                  <span className="font-mono-tabular text-slate-400 shrink-0">
                    {log.actorEmail} · {new Date(log.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </GlassPanel>

      {/* Remaining Purse Telemetry */}
      {franchises.length > 0 && (
        <GlassPanel accent="obsidian" className="p-6 space-y-4">
          <h3 className="font-display text-base font-semibold text-white">
            Franchise Purse Utilization
          </h3>
          <PurseAllocationChart
            items={franchises.map((f) => ({
              label: f.shortCode,
              sublabel: f.name,
              spent: Math.max(0, f.purseTotal - f.purseRemaining),
              remaining: f.purseRemaining,
              cap: f.purseTotal || tournament.config.franchisePurseCap,
            }))}
            formatVal={(val) => formatCurrency(val, currency)}
          />
        </GlassPanel>
      )}
    </div>
  );
};
