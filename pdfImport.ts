/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type {
  BattingStyle,
  BowlingStyle,
  Player,
  PlayerPrivateContact,
  PlayerRole,
} from '../types/pitchpro';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedPlayerImportRow {
  tempId: string;
  publicData: Omit<Player, 'id' | 'tournamentId' | 'createdAt' | 'updatedAt'>;
  contactData: Omit<PlayerPrivateContact, 'playerId' | 'tournamentId' | 'updatedAt'>;
  sourceLine: string;
  warnings: string[];
  isDuplicate: boolean;
}

export function generatePlayerCode(seedIndex = 0): string {
  const yr = new Date().getFullYear().toString().slice(-2);
  const rand = Math.floor(1000 + Math.random() * 9000);
  const suffix = String((seedIndex % 90) + 10);
  return `PP${yr}-${rand}${suffix}`;
}

function normalizeRole(raw: string): PlayerRole {
  const v = raw.toLowerCase();
  if (v.includes('keep') || v.includes('wk')) return 'wicket_keeper';
  if (v.includes('all')) return 'all_rounder';
  if (v.includes('bowl')) return 'bowler';
  return 'batter';
}

function normalizeBatting(raw: string): BattingStyle {
  return raw.toLowerCase().includes('left') ? 'left_hand' : 'right_hand';
}

function normalizeBowling(raw: string): BowlingStyle {
  const v = raw.toLowerCase();
  if (v.includes('left') && v.includes('fast')) return 'left_arm_fast';
  if (v.includes('left') && v.includes('spin')) return 'left_arm_spin';
  if (v.includes('left')) return 'left_arm_medium';
  if (v.includes('right') && v.includes('fast')) return 'right_arm_fast';
  if (v.includes('right') && v.includes('spin')) return 'right_arm_spin';
  if (v.includes('right')) return 'right_arm_medium';
  return 'none';
}

export function detectPlayerRowWarningsAndDuplicates(
  row: Pick<ParsedPlayerImportRow, 'publicData' | 'contactData'>,
  existingNamesNormalized: Set<string>,
  batchNamesSeen: Set<string>
): { warnings: string[]; isDuplicate: boolean } {
  const warnings: string[] = [];
  const normName = row.publicData.fullName.trim().toLowerCase();
  const isDuplicate =
    normName.length > 0 && (existingNamesNormalized.has(normName) || batchNamesSeen.has(normName));

  if (isDuplicate) {
    warnings.push('Duplicate player name found in tournament roster or upload batch.');
  }
  if (!row.publicData.nationality.trim()) {
    warnings.push('Missing nationality.');
  }
  if (!row.contactData.phone.trim() && !row.contactData.email.trim()) {
    warnings.push('Missing private phone and email.');
  }
  if (!row.contactData.village.trim() && !row.contactData.residentialAddress.trim()) {
    warnings.push('Missing village/address.');
  }
  if (!row.contactData.dateOfBirth.trim() && !row.contactData.age) {
    warnings.push('Missing age or date of birth.');
  }
  return { warnings, isDuplicate };
}

export function parseStructuredLines(
  lines: string[],
  defaultBasePrice: number,
  existingPlayers: Player[] = []
): ParsedPlayerImportRow[] {
  const existingNames = new Set(existingPlayers.map((p) => p.fullName.trim().toLowerCase()));
  const batchSeen = new Set<string>();
  const players: ParsedPlayerImportRow[] = [];

  lines.forEach((line, idx) => {
    if (/^(name|player|full\s*name|sr\.?\s*no|#)/i.test(line)) return;

    const parts = line
      .split(/[|;,\t]+/)
      .map((p) => p.trim())
      .filter(Boolean);

    if (parts.length < 2) return;

    if (/^\d{1,4}$/.test(parts[0]) && parts.length >= 3) {
      parts.shift();
    }

    const fullName = parts[0];
    if (!fullName || fullName.length < 2 || /^\d+$/.test(fullName)) return;

    const roleRaw = parts[1] ?? 'batter';
    const nationality = parts[2] ?? 'Domestic';
    const priceRaw = parts[3] ?? '';
    const parsedPrice = Number(priceRaw.replace(/[^0-9.]/g, ''));
    const basePrice =
      Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : defaultBasePrice;
    const marqueeSet = parts[4] ?? 'Set A';
    const battingRaw = parts[5] ?? 'right';
    const bowlingRaw = parts[6] ?? 'none';
    const previousTeam = parts[7] ?? '';
    const village = parts[8] ?? '';
    const ageCandidate = parts.find((p) => /^\d{2}$/.test(p) && Number(p) >= 13 && Number(p) <= 65);
    const email = parts.find((p) => p.includes('@')) ?? '';
    const phone = parts.find((p) => /\+?\d[\d\s-]{7,}/.test(p)) ?? '';

    const isOverseas =
      nationality.toLowerCase() !== 'domestic' &&
      nationality.toLowerCase() !== 'local' &&
      nationality.toLowerCase() !== 'india' &&
      nationality.toLowerCase() !== 'in';

    const publicData: ParsedPlayerImportRow['publicData'] = {
      playerCode: generatePlayerCode(idx),
      fullName,
      jerseyNumber: null,
      photoDataUrl: null,
      role: normalizeRole(roleRaw),
      battingStyle: normalizeBatting(battingRaw),
      bowlingStyle: normalizeBowling(bowlingRaw),
      nationality,
      previousTeam,
      isOverseas,
      marqueeSet,
      basePrice,
      registrationStatus: 'pending',
      auctionStatus: 'registered',
      auctionRound: 1,
      soldToFranchiseId: null,
      soldPrice: null,
      stats: {
        matches: 0,
        runs: 0,
        wickets: 0,
        strikeRate: 0,
        economy: 0,
        highestScore: '0',
        bestBowling: '0/0',
      },
      importedFromPdf: true,
    };

    const contactData: ParsedPlayerImportRow['contactData'] = {
      age: ageCandidate ? Number(ageCandidate) : null,
      dateOfBirth: '',
      village,
      residentialAddress: village,
      phone,
      email,
      emergencyContactName: '',
      emergencyContactPhone: '',
    };

    const { warnings, isDuplicate } = detectPlayerRowWarningsAndDuplicates(
      { publicData, contactData },
      existingNames,
      batchSeen
    );
    batchSeen.add(fullName.trim().toLowerCase());

    players.push({
      tempId: `import_${idx}_${Date.now()}`,
      publicData,
      contactData,
      sourceLine: line,
      warnings,
      isDuplicate,
    });
  });

  return players;
}

/**
 * Extracts embedded text lines from a PDF file entirely in the browser (zero server/AI cost).
 * Local OCR for scanned/image-only PDFs is intentionally omitted to preserve zero-cost offline Spark compatibility;
 * scanned PDFs without a text layer are detected via `hasTextLayer: false` and surfaced honestly.
 */
export async function parsePlayersFromPdf(
  file: File,
  defaultBasePrice: number,
  existingPlayers: Player[] = []
): Promise<{
  linesExtracted: number;
  hasTextLayer: boolean;
  ocrAvailable: false;
  players: ParsedPlayerImportRow[];
}> {
  const isCsvOrText =
    file.type === 'text/csv' ||
    file.type === 'text/plain' ||
    file.name.toLowerCase().endsWith('.csv') ||
    file.name.toLowerCase().endsWith('.txt');

  if (isCsvOrText) {
    const text = await file.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return {
      linesExtracted: lines.length,
      hasTextLayer: lines.length > 0,
      ocrAvailable: false,
      players: parseStructuredLines(lines, defaultBasePrice, existingPlayers),
    };
  }

  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  const allLines: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    const rowsByY = new Map<number, Array<{ x: number; str: string }>>();
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const y = Math.round(item.transform[5] / 4) * 4;
      const x = item.transform[4];
      const existing = rowsByY.get(y) ?? [];
      existing.push({ x, str: item.str.trim() });
      rowsByY.set(y, existing);
    }

    const sortedYs = Array.from(rowsByY.keys()).sort((a, b) => b - a);
    for (const y of sortedYs) {
      const items = rowsByY.get(y)!.sort((a, b) => a.x - b.x);
      const line = items.map((it) => it.str).join(' | ');
      if (line.trim()) allLines.push(line.trim());
    }
  }

  return {
    linesExtracted: allLines.length,
    hasTextLayer: allLines.length > 0,
    ocrAvailable: false,
    players: parseStructuredLines(allLines, defaultBasePrice, existingPlayers),
  };
}
