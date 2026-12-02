/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar,
  Check,
  Copy,
  Download,
  FileText,
  Gavel,
  KeyRound,
  Lock,
  Plus,
  RotateCcw,
  Settings,
  Shield,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import stadiumHeroImg from '../assets/images/stadium_broadcast_hero_1796154148377.jpg';
import { AdminAuctionDraftPanel } from '../components/admin/AdminAuctionDraftPanel';
import { AdminMatchFixturesPanel } from '../components/admin/AdminMatchFixturesPanel';
import { AdminReportsBackupPanel } from '../components/admin/AdminReportsBackupPanel';
import {
  AnimatedNumber,
  AutoSaveStatusBadge,
  DashboardSkeleton,
  EmptyState,
  ErrorBanner,
  GlassPanel,
  RoleHeroBanner,
  formatCurrency,
  formatRoleLabel,
} from '../components/ui/BroadcastPrimitives';
import { PurseAllocationChart } from '../components/ui/PremiumCharts';
import { useAuth } from '../contexts/AuthContext';
import {
  DEFAULT_TOURNAMENT_CONFIG,
  normalizeTestMatchConfig,
  normalizeTournamentConfig,
} from '../domain/tournamentConfig';
import { useAutoSaveDraft } from '../hooks/useAutoSaveDraft';
import { useConnectionStatus } from '../hooks/useConnectionStatus';
import { TRANSLATIONS } from '../i18n/translations';
import { loadLocalFormDraft } from '../services/offlineRecovery';
import {
  detectPlayerRowWarningsAndDuplicates,
  type ParsedPlayerImportRow,
} from '../services/pdfImport';
import {
  adminCreateAndInviteAccount,
  approvePlayerRegistration,
  assignOfficialToTournament,
  assignPlayerDirectlyToSquad,
  assignUserToFranchise,
  bulkImportPlayers,
  createAnnouncement,
  createFranchise,
  createSeason,
  createTournament,
  deleteAnnouncement,
  deletePlayer,
  exportTournamentBackup,
  registerPlayer,
  removeFranchise,
  removePlayerFromSquad,
  reviewAccessRequest,
  subscribeCollection,
  subscribeValue,
  updateTournament,
  updateUserRoleAndTier,
} from '../services/rtdb';
import type {
  AccessRequest,
  AuctionMode,
  AuctionSession,
  AuditLogEntry,
  BackupMeta,
  BallEvent,
  BattingStyle,
  BowlingStyle,
  DraftOrderRound,
  Franchise,
  FranchiseMember,
  Innings,
  Match,
  Player,
  PlayerPrivateContact,
  PlayerRole,
  PlayerTournamentStats,
  PointsTableRow,
  PurchaseRecord,
  RetentionRecord,
  ScorerTier,
  Season,
  SquadEntry,
  TestMatchConfig,
  TieBreakerCriterion,
  Tournament,
  TournamentAnnouncement,
  TournamentConfig,
  TournamentFormat,
  TournamentScheduleFormat,
  TournamentStatus,
  UserProfile,
  UserRole,
} from '../types/pitchpro';

type AdminSection =
  | 'overview'
  | 'settings'
  | 'franchises'
  | 'players'
  | 'auction'
  | 'fixtures'
  | 'reports';

async function compressPhotoToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Select a valid PNG, JPEG, or WebP image file.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load selected image.'));
      el.src = objectUrl;
    });
    const maxDim = 240;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(48, Math.round(img.width * scale));
    const height = Math.max(48, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser canvas is unavailable for image compression.');
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    if (dataUrl.length > 90_000) {
      throw new Error('Compressed photo is still too large for RTDB. Choose a smaller image.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const AdminDashboardPage: React.FC = () => {
  const { profile, language, authMode, sendPasswordReset, generateAdminResetPath } = useAuth();
  const { isOnline, rtdbConnected } = useConnectionStatus();
  const t = TRANSLATIONS[language];

  const [section, setSection] = useState<AdminSection>('overview');

  const [seasons, setSeasons] = useState<Season[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [selectedTournamentId, setSelectedTournamentId] = useState('');
  const [franchises, setFranchises] = useState<Franchise[]>([]);
  const [franchiseMembersMap, setFranchiseMembersMap] = useState<
    Record<string, Record<string, FranchiseMember>>
  >({});
  const [players, setPlayers] = useState<Player[]>([]);
  const [playerContacts, setPlayerContacts] = useState<Record<string, PlayerPrivateContact>>({});
  const [accessRequests, setAccessRequests] = useState<AccessRequest[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [auction, setAuction] = useState<AuctionSession | null>(null);
  const [draftRounds, setDraftRounds] = useState<Record<string, DraftOrderRound>>({});
  const [retentions, setRetentions] = useState<RetentionRecord[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [squadsByFranchise, setSquadsByFranchise] = useState<
    Record<string, Record<string, SquadEntry>>
  >({});
  const [rawInningsByMatch, setRawInningsByMatch] = useState<
    Record<string, Record<string, Innings>>
  >({});
  const [rawBallsByMatch, setRawBallsByMatch] = useState<
    Record<string, Record<string, BallEvent>>
  >({});
  const [pointsRows, setPointsRows] = useState<PointsTableRow[]>([]);
  const [playerStats, setPlayerStats] = useState<PlayerTournamentStats[]>([]);
  const [backupMeta, setBackupMeta] = useState<BackupMeta | null>(null);
  const [announcements, setAnnouncements] = useState<TournamentAnnouncement[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [oneTimeSetupUrl, setOneTimeSetupUrl] = useState<{ email: string; url: string } | null>(
    null
  );
  const [copiedSetupUrl, setCopiedSetupUrl] = useState(false);
  const [busy, setBusy] = useState(false);

  // Season Form State
  const [seasonName, setSeasonName] = useState('');
  const [seasonYear, setSeasonYear] = useState(new Date().getFullYear());
  const [seasonStart, setSeasonStart] = useState('');
  const [seasonEnd, setSeasonEnd] = useState('');

  // Tournament Config Editor / Create State
  const [tMode, setTMode] = useState<'create' | 'edit'>('create');
  const [tName, setTName] = useState('');
  const [tShortName, setTShortName] = useState('');
  const [tFormat, setTFormat] = useState<TournamentFormat>('T20');
  const [tVenueCity, setTVenueCity] = useState('');
  const [tSeasonId, setTSeasonId] = useState('');
  const [tCfg, setTCfg] = useState<TournamentConfig>(DEFAULT_TOURNAMENT_CONFIG);

  // Test Match Tournament Config State
  const [tTestDays, setTTestDays] = useState(5);
  const [tTestOversPerDay, setTTestOversPerDay] = useState(90);
  const [tTestInningsPerTeam, setTTestInningsPerTeam] = useState<1 | 2>(2);
  const [tTestFollowOnEnabled, setTTestFollowOnEnabled] = useState(true);
  const [tTestFollowOnMargin, setTTestFollowOnMargin] = useState(200);
  const [tTestAllowDeclaration, setTTestAllowDeclaration] = useState(true);
  const [tTestNewBallOvers, setTTestNewBallOvers] = useState(80);

  // Direct Squad Assignment State
  const [directAssignPlayerId, setDirectAssignPlayerId] = useState('');
  const [directAssignFranchiseId, setDirectAssignFranchiseId] = useState('');
  const [pDirectFranchiseId, setPDirectFranchiseId] = useState('');

  // Announcement Form
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annPriority, setAnnPriority] = useState<'info' | 'important'>('info');

  // Franchise Form State
  const [fName, setFName] = useState('');
  const [fCode, setFCode] = useState('');
  const [fCity, setFCity] = useState('');
  const [fPrimaryColor, setFPrimaryColor] = useState('#D4AF37');
  const [fSecondaryColor, setFSecondaryColor] = useState('#0B162C');

  // Admin Account Invite Form State
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<UserRole, 'admin'>>('franchise_owner');
  const [inviteScorerTier, setInviteScorerTier] = useState<ScorerTier>('scorer');
  const [inviteFranchiseId, setInviteFranchiseId] = useState('');

  // Player Registration Form State (Complete Batch 1 + 2 fields)
  const [pCode, setPCode] = useState('');
  const [pName, setPName] = useState('');
  const [pRole, setPRole] = useState<PlayerRole>('batter');
  const [pBat, setPBat] = useState<BattingStyle>('right_hand');
  const [pBowl, setPBowl] = useState<BowlingStyle>('none');
  const [pNation, setPNation] = useState('India');
  const [pPrevTeam, setPPrevTeam] = useState('');
  const [pOverseas, setPOverseas] = useState(false);
  const [pSet, setPSet] = useState('Marquee');
  const [pBasePrice, setPBasePrice] = useState(5000);
  const [pRegStatus, setPRegStatus] = useState<'approved' | 'pending'>('approved');
  const [pPhotoDataUrl, setPPhotoDataUrl] = useState<string | null>(null);
  const [pAge, setPAge] = useState<string>('');
  const [pDob, setPDob] = useState('');
  const [pVillage, setPVillage] = useState('');
  const [pAddress, setPAddress] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pEmergencyName, setPEmergencyName] = useState('');
  const [pEmergencyPhone, setPEmergencyPhone] = useState('');
  const [inspectedPlayerId, setInspectedPlayerId] = useState<string | null>(null);

  // PDF / CSV Import State
  const [pdfPreview, setPdfPreview] = useState<ParsedPlayerImportRow[]>([]);
  const [pdfFileName, setPdfFileName] = useState('');
  const [pdfParsing, setPdfParsing] = useState(false);
  const [pdfWarning, setPdfWarning] = useState<string | null>(null);

  const [approvalFranchiseMap, setApprovalFranchiseMap] = useState<Record<string, string>>({});

  useEffect(() => {
    const onSubError = (err: Error) => {
      setError(err.message);
      setLoading(false);
    };
    const u1 = subscribeCollection<Season>(
      'seasons',
      (list) => {
        const sorted = [...list].sort((a, b) => b.year - a.year);
        setSeasons(sorted);
        if (sorted.length > 0 && !tSeasonId) {
          setTSeasonId(sorted[0].id);
        }
      },
      onSubError
    );
    const u2 = subscribeCollection<Tournament>(
      'tournaments',
      (list) => {
        const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
        setTournaments(sorted);
        if (sorted.length > 0 && !selectedTournamentId) {
          setSelectedTournamentId(sorted[0].id);
        }
        setLoading(false);
      },
      onSubError
    );
    const u3 = subscribeCollection<AccessRequest>(
      'accessRequests',
      (list) => setAccessRequests([...list].sort((a, b) => b.createdAt - a.createdAt)),
      onSubError
    );
    const u4 = subscribeCollection<UserProfile>(
      'users',
      (list) => setUsers([...list].sort((a, b) => b.createdAt - a.createdAt)),
      onSubError
    );
    const u5 = subscribeCollection<AuditLogEntry>(
      'auditLogs',
      (list) => setAuditLogs([...list].sort((a, b) => b.timestamp - a.timestamp).slice(0, 60)),
      onSubError
    );

    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, [selectedTournamentId, tSeasonId]);

  useEffect(() => {
    if (!selectedTournamentId) {
      setFranchises([]);
      setFranchiseMembersMap({});
      setPlayers([]);
      setPlayerContacts({});
      setMatches([]);
      setAuction(null);
      setDraftRounds({});
      setRetentions([]);
      setPurchases([]);
      setSquadsByFranchise({});
      setRawInningsByMatch({});
      setRawBallsByMatch({});
      setPointsRows([]);
      setPlayerStats([]);
      setBackupMeta(null);
      setAnnouncements([]);
      return;
    }

    const onSubError = (err: Error) => setError(err.message);
    const subs = [
      subscribeCollection<Franchise>(
        `franchises/${selectedTournamentId}`,
        setFranchises,
        onSubError
      ),
      subscribeValue<Record<string, Record<string, FranchiseMember>>>(
        `franchiseMembers/${selectedTournamentId}`,
        (v) => setFranchiseMembersMap(v ?? {}),
        onSubError
      ),
      subscribeCollection<Player>(`players/${selectedTournamentId}`, setPlayers, onSubError),
      subscribeValue<Record<string, PlayerPrivateContact>>(
        `playerContacts/${selectedTournamentId}`,
        (v) => setPlayerContacts(v ?? {}),
        onSubError
      ),
      subscribeCollection<Match>(`matches/${selectedTournamentId}`, setMatches, onSubError),
      subscribeValue<AuctionSession>(`auctions/${selectedTournamentId}`, setAuction, onSubError),
      subscribeValue<Record<string, DraftOrderRound>>(
        `draftOrders/${selectedTournamentId}/rounds`,
        (v) => setDraftRounds(v ?? {}),
        onSubError
      ),
      subscribeCollection<RetentionRecord>(
        `retentions/${selectedTournamentId}`,
        setRetentions,
        onSubError
      ),
      subscribeCollection<PurchaseRecord>(
        `purchases/${selectedTournamentId}`,
        setPurchases,
        onSubError
      ),
      subscribeValue<Record<string, Record<string, SquadEntry>>>(
        `squads/${selectedTournamentId}`,
        (v) => setSquadsByFranchise(v ?? {}),
        onSubError
      ),
      subscribeValue<Record<string, Record<string, Innings>>>(
        `innings/${selectedTournamentId}`,
        (v) => setRawInningsByMatch(v ?? {}),
        onSubError
      ),
      subscribeValue<Record<string, Record<string, BallEvent>>>(
        `ballEvents/${selectedTournamentId}`,
        (v) => setRawBallsByMatch(v ?? {}),
        onSubError
      ),
      subscribeCollection<PointsTableRow>(
        `pointsTable/${selectedTournamentId}`,
        setPointsRows,
        onSubError
      ),
      subscribeCollection<PlayerTournamentStats>(
        `playerStats/${selectedTournamentId}`,
        setPlayerStats,
        onSubError
      ),
      subscribeValue<BackupMeta>(
        `backupMeta/${selectedTournamentId}`,
        setBackupMeta,
        onSubError
      ),
      subscribeCollection<TournamentAnnouncement>(
        `announcements/${selectedTournamentId}`,
        (list) => setAnnouncements([...list].sort((a, b) => b.createdAt - a.createdAt)),
        onSubError
      ),
    ];

    return () => {
      subs.forEach((unsub) => unsub());
    };
  }, [selectedTournamentId]);

  const activeTournament = useMemo(
    () => tournaments.find((item) => item.id === selectedTournamentId) ?? null,
    [tournaments, selectedTournamentId]
  );

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

  const unassignedPlayers = useMemo(() => {
    const assignedIds = new Set<string>();
    for (const fId of Object.keys(squadsByFranchise)) {
      for (const pId of Object.keys(squadsByFranchise[fId] ?? {})) {
        assignedIds.add(pId);
      }
    }
    return players.filter((p) => !assignedIds.has(p.id) && p.auctionStatus !== 'sold');
  }, [players, squadsByFranchise]);

  const tourneyDraftKey =
    tMode === 'edit' && activeTournament
      ? `admin_tourney_edit_${activeTournament.id}`
      : 'admin_tourney_create';

  const tourneyDraftValue = useMemo(
    () => ({
      tName,
      tShortName,
      tFormat,
      tVenueCity,
      tSeasonId,
      tCfg,
    }),
    [tName, tShortName, tFormat, tVenueCity, tSeasonId, tCfg]
  );

  const handleRemoteTourneySave = useCallback(
    async (val: typeof tourneyDraftValue, expectedUpdatedAt: number | null) => {
      if (!profile || !activeTournament || tMode !== 'edit') return;
      if (!val.tName.trim() || !val.tShortName.trim()) return;
      await updateTournament(
        activeTournament.id,
        {
          seasonId: val.tSeasonId || activeTournament.seasonId,
          name: val.tName.trim(),
          shortName: val.tShortName.trim().toUpperCase(),
          format: val.tFormat,
          venueCity: val.tVenueCity.trim(),
          config: normalizeTournamentConfig(val.tCfg),
        },
        profile,
        { expectedUpdatedAt }
      );
    },
    [profile, activeTournament, tMode]
  );

  const tourneyDraft = useAutoSaveDraft({
    draftKey: tourneyDraftKey,
    value: tourneyDraftValue,
    serverUpdatedAt: tMode === 'edit' ? (activeTournament?.updatedAt ?? null) : null,
    isOnline: isOnline && rtdbConnected,
    remoteEnabled:
      tMode === 'edit' &&
      Boolean(activeTournament) &&
      Boolean(profile) &&
      tName.trim().length > 0 &&
      tShortName.trim().length > 0 &&
      !busy,
    label:
      tMode === 'edit' && activeTournament
        ? `${activeTournament.shortName} ruleset`
        : 'New tournament draft',
    onRemoteSave: handleRemoteTourneySave,
    onRestoreDraft: (restored) => {
      setTName(restored.tName ?? '');
      setTShortName(restored.tShortName ?? '');
      if (restored.tFormat) setTFormat(restored.tFormat);
      setTVenueCity(restored.tVenueCity ?? '');
      if (restored.tSeasonId) setTSeasonId(restored.tSeasonId);
      if (restored.tCfg) setTCfg(normalizeTournamentConfig(restored.tCfg));
    },
  });

  const lastLoadedEditRef = useRef<string>('');

  // Sync edit form when switching to edit mode or changing active tournament
  useEffect(() => {
    if (tMode === 'edit' && activeTournament) {
      const editIdentity = `edit:${activeTournament.id}`;
      if (lastLoadedEditRef.current === editIdentity) return;
      lastLoadedEditRef.current = editIdentity;
      const editKey = `admin_tourney_edit_${activeTournament.id}`;
      const existingDraft = loadLocalFormDraft<typeof tourneyDraftValue>(editKey);
      if (existingDraft?.dirty) {
        return;
      }
      const normCfg = normalizeTournamentConfig(activeTournament.config);
      setTName(activeTournament.name);
      setTShortName(activeTournament.shortName);
      setTFormat(activeTournament.format);
      setTVenueCity(activeTournament.venueCity);
      setTSeasonId(activeTournament.seasonId);
      setTCfg(normCfg);
      const tc = normalizeTestMatchConfig(normCfg.testConfig);
      setTTestDays(tc.durationDays);
      setTTestOversPerDay(tc.oversPerDay);
      setTTestInningsPerTeam(tc.inningsPerTeam);
      setTTestFollowOnEnabled(tc.followOnEnabled);
      setTTestFollowOnMargin(tc.followOnMarginRuns);
      setTTestAllowDeclaration(tc.allowDeclaration);
      setTTestNewBallOvers(tc.newBallAfterOvers);
      tourneyDraft.markCleanBaseline(
        {
          tName: activeTournament.name,
          tShortName: activeTournament.shortName,
          tFormat: activeTournament.format,
          tVenueCity: activeTournament.venueCity,
          tSeasonId: activeTournament.seasonId,
          tCfg: normCfg,
        },
        activeTournament.updatedAt ?? null
      );
    } else if (tMode === 'create') {
      lastLoadedEditRef.current = 'create';
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tMode, activeTournament?.id]);

  const franchiseDraftValue = useMemo(
    () => ({ fName, fCode, fCity, fPrimaryColor, fSecondaryColor }),
    [fName, fCode, fCity, fPrimaryColor, fSecondaryColor]
  );

  const franchiseDraft = useAutoSaveDraft({
    draftKey: `admin_franchise_create_${selectedTournamentId || 'none'}`,
    value: franchiseDraftValue,
    serverUpdatedAt: null,
    isOnline: isOnline && rtdbConnected,
    remoteEnabled: false,
    label: 'New franchise draft',
    onRemoteSave: async () => undefined,
    onRestoreDraft: (d) => {
      setFName(d.fName ?? '');
      setFCode(d.fCode ?? '');
      setFCity(d.fCity ?? '');
      if (d.fPrimaryColor) setFPrimaryColor(d.fPrimaryColor);
      if (d.fSecondaryColor) setFSecondaryColor(d.fSecondaryColor);
    },
  });

  const playerDraftValue = useMemo(
    () => ({
      pCode,
      pName,
      pRole,
      pBat,
      pBowl,
      pNation,
      pPrevTeam,
      pOverseas,
      pSet,
      pBasePrice,
      pRegStatus,
      pAge,
      pDob,
      pVillage,
      pAddress,
      pPhone,
      pEmail,
      pEmergencyName,
      pEmergencyPhone,
    }),
    [
      pCode,
      pName,
      pRole,
      pBat,
      pBowl,
      pNation,
      pPrevTeam,
      pOverseas,
      pSet,
      pBasePrice,
      pRegStatus,
      pAge,
      pDob,
      pVillage,
      pAddress,
      pPhone,
      pEmail,
      pEmergencyName,
      pEmergencyPhone,
    ]
  );

  const playerDraft = useAutoSaveDraft({
    draftKey: `admin_player_create_${selectedTournamentId || 'none'}`,
    value: playerDraftValue,
    serverUpdatedAt: null,
    isOnline: isOnline && rtdbConnected,
    remoteEnabled: false,
    label: 'New player draft',
    onRemoteSave: async () => undefined,
    onRestoreDraft: (d) => {
      setPCode(d.pCode ?? '');
      setPName(d.pName ?? '');
      if (d.pRole) setPRole(d.pRole);
      if (d.pBat) setPBat(d.pBat);
      if (d.pBowl) setPBowl(d.pBowl);
      if (d.pNation) setPNation(d.pNation);
      setPPrevTeam(d.pPrevTeam ?? '');
      if (typeof d.pOverseas === 'boolean') setPOverseas(d.pOverseas);
      if (d.pSet) setPSet(d.pSet);
      if (typeof d.pBasePrice === 'number') setPBasePrice(d.pBasePrice);
      if (d.pRegStatus) setPRegStatus(d.pRegStatus);
      setPAge(d.pAge ?? '');
      setPDob(d.pDob ?? '');
      setPVillage(d.pVillage ?? '');
      setPAddress(d.pAddress ?? '');
      setPPhone(d.pPhone ?? '');
      setPEmail(d.pEmail ?? '');
      setPEmergencyName(d.pEmergencyName ?? '');
      setPEmergencyPhone(d.pEmergencyPhone ?? '');
    },
  });

  const inningsByMatch = useMemo(() => {
    const out: Record<string, Innings[]> = {};
    for (const [mId, map] of Object.entries(rawInningsByMatch)) {
      out[mId] = Object.values(map ?? {});
    }
    return out;
  }, [rawInningsByMatch]);

  const ballsByMatch = useMemo(() => {
    const out: Record<string, BallEvent[]> = {};
    for (const [mId, map] of Object.entries(rawBallsByMatch)) {
      out[mId] = Object.values(map ?? {});
    }
    return out;
  }, [rawBallsByMatch]);

  const pendingRequests = useMemo(
    () => accessRequests.filter((r) => r.status === 'pending'),
    [accessRequests]
  );

  const runAdminAction = async (
    action: () => Promise<void>,
    successMessage?: string
  ): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      await action();
      if (successMessage) setNotice(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSeason = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    await runAdminAction(async () => {
      const created = await createSeason(
        {
          name: seasonName.trim(),
          year: Number(seasonYear),
          startDate: seasonStart,
          endDate: seasonEnd,
          isActive: true,
        },
        profile
      );
      setTSeasonId(created.id);
      setSeasonName('');
    }, `Season "${seasonName.trim()}" created.`);
  };

  const handleSaveTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const testConfigToUse: TestMatchConfig | null =
      tFormat === 'Test'
        ? normalizeTestMatchConfig({
            durationDays: tTestDays,
            inningsPerTeam: tTestInningsPerTeam,
            followOnEnabled: tTestFollowOnEnabled,
            followOnMarginRuns: tTestFollowOnMargin,
            allowDeclaration: tTestAllowDeclaration,
            oversPerDay: tTestOversPerDay,
            newBallAfterOvers: tTestNewBallOvers,
            drawOnTimeExpiry: true,
          })
        : (tCfg.testConfig ?? null);

    const cfgWithTest: TournamentConfig = {
      ...tCfg,
      testConfig: testConfigToUse,
      pointsWin: tFormat === 'Test' && tCfg.pointsWin === 2 ? 12 : tCfg.pointsWin,
      pointsTie: tFormat === 'Test' && tCfg.pointsTie === 1 ? 6 : tCfg.pointsTie,
      pointsNoResult: tFormat === 'Test' && tCfg.pointsNoResult === 1 ? 4 : tCfg.pointsNoResult,
    };
    const normalized = normalizeTournamentConfig(cfgWithTest);

    if (tMode === 'edit' && activeTournament) {
      await runAdminAction(
        async () => {
          await updateTournament(
            activeTournament.id,
            {
              seasonId: tSeasonId || activeTournament.seasonId,
              name: tName.trim(),
              shortName: tShortName.trim().toUpperCase(),
              format: tFormat,
              venueCity: tVenueCity.trim(),
              config: normalized,
            },
            profile
          );
          tourneyDraft.markCleanBaseline(
            {
              tName: tName.trim(),
              tShortName: tShortName.trim().toUpperCase(),
              tFormat,
              tVenueCity: tVenueCity.trim(),
              tSeasonId: tSeasonId || activeTournament.seasonId,
              tCfg: normalized,
            },
            Date.now()
          );
        },
        `Updated configuration for ${tName.trim()}.`
      );
      return;
    }

    await runAdminAction(async () => {
      const created = await createTournament(
        {
          seasonId: tSeasonId || 'default',
          name: tName.trim(),
          shortName: tShortName.trim().toUpperCase(),
          format: tFormat,
          venueCity: tVenueCity.trim(),
          status: 'registration',
          config: normalized,
        },
        profile
      );
      setSelectedTournamentId(created.id);
      setTName('');
      setTShortName('');
      tourneyDraft.markCleanBaseline(
        {
          tName: '',
          tShortName: '',
          tFormat,
          tVenueCity: '',
          tSeasonId: tSeasonId || 'default',
          tCfg: normalized,
        },
        null
      );
    }, `Tournament "${tName.trim()}" created and active.`);
  };

  const handleDirectSquadAssign = async () => {
    if (!profile || !activeTournament || !directAssignPlayerId || !directAssignFranchiseId) return;
    const player = players.find((p) => p.id === directAssignPlayerId);
    const franchise = franchises.find((f) => f.id === directAssignFranchiseId);
    if (!player || !franchise) return;

    await runAdminAction(async () => {
      await assignPlayerDirectlyToSquad(
        activeTournament.id,
        franchise.id,
        player,
        franchise,
        profile
      );
      setDirectAssignPlayerId('');
    }, `Assigned ${player.fullName} directly to ${franchise.name} (${franchise.shortCode}).`);
  };

  const handleRemoveFromSquad = async (franchiseId: string, playerId: string, playerName: string) => {
    if (!profile || !activeTournament) return;
    await runAdminAction(async () => {
      await removePlayerFromSquad(activeTournament.id, franchiseId, playerId, profile);
    }, `Removed ${playerName} from franchise squad.`);
  };

  const handleCreateFranchise = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !activeTournament) return;
    const cfg = normalizeTournamentConfig(activeTournament.config);
    await runAdminAction(async () => {
      await createFranchise(
        {
          tournamentId: activeTournament.id,
          name: fName.trim(),
          shortCode: fCode.trim().toUpperCase(),
          city: fCity.trim(),
          primaryColor: fPrimaryColor,
          secondaryColor: fSecondaryColor,
          purseTotal: cfg.franchisePurseCap,
          purseRemaining: cfg.franchisePurseCap,
          maxSquadSize: cfg.maxSquadSize,
          retainedCount: 0,
          status: 'active',
        },
        profile
      );
      setFName('');
      setFCode('');
      setFCity('');
      franchiseDraft.markCleanBaseline(
        { fName: '', fCode: '', fCity: '', fPrimaryColor, fSecondaryColor },
        null
      );
    }, `Franchise "${fName.trim()}" registered.`);
  };

  const handleInviteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const targetEmail = inviteEmail.trim();
    let createdPath: string | undefined;
    await runAdminAction(async () => {
      const created = await adminCreateAndInviteAccount(
        {
          email: inviteEmail,
          displayName: inviteName,
          role: inviteRole,
          scorerTier: inviteRole === 'scorer' ? inviteScorerTier : null,
          franchiseId:
            inviteRole === 'franchise_owner'
              ? inviteFranchiseId || franchises[0]?.id || null
              : null,
          tournamentId: activeTournament?.id ?? null,
        },
        profile
      );
      createdPath = created.oneTimeSetupPath;
      if (createdPath && typeof window !== 'undefined') {
        setOneTimeSetupUrl({
          email: targetEmail,
          url: `${window.location.origin}${createdPath}`,
        });
        setCopiedSetupUrl(false);
      }
      setInviteEmail('');
      setInviteName('');
    }, authMode === 'built_in_server' ? `Account created for ${targetEmail}. Share the one-time password setup link below.` : `Account created for ${targetEmail} and password setup email dispatched.`);
  };

  const handlePlayerPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressPhotoToDataUrl(file);
      setPPhotoDataUrl(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process player photo.');
    }
  };

  const handleRegisterPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !activeTournament) return;
    await runAdminAction(async () => {
      const created = await registerPlayer(
        {
          playerCode: pCode.trim() || undefined,
          tournamentId: activeTournament.id,
          fullName: pName.trim(),
          jerseyNumber: null,
          photoDataUrl: pPhotoDataUrl,
          role: pRole,
          battingStyle: pBat,
          bowlingStyle: pBowl,
          nationality: pNation.trim(),
          previousTeam: pPrevTeam.trim(),
          isOverseas: pOverseas,
          marqueeSet: pSet.trim() || 'Set A',
          basePrice: Number(pBasePrice),
          registrationStatus: pRegStatus,
          auctionStatus: pDirectFranchiseId ? 'sold' : 'registered',
          auctionRound: 1,
          soldToFranchiseId: pDirectFranchiseId || null,
          soldPrice: pDirectFranchiseId ? Number(pBasePrice) : null,
          stats: {
            matches: 0,
            runs: 0,
            wickets: 0,
            strikeRate: 0,
            economy: 0,
            highestScore: '0',
            bestBowling: '0/0',
          },
        },
        {
          age: pAge ? Number(pAge) : null,
          dateOfBirth: pDob,
          village: pVillage.trim(),
          residentialAddress: pAddress.trim(),
          phone: pPhone.trim(),
          email: pEmail.trim(),
          emergencyContactName: pEmergencyName.trim(),
          emergencyContactPhone: pEmergencyPhone.trim(),
        },
        profile
      );
      setPCode('');
      setPName('');
      setPPrevTeam('');
      setPDirectFranchiseId('');
      setPPhotoDataUrl(null);
      setPAge('');
      setPDob('');
      setPVillage('');
      setPAddress('');
      setPPhone('');
      setPEmail('');
      setPEmergencyName('');
      setPEmergencyPhone('');
      playerDraft.markCleanBaseline(
        {
          pCode: '',
          pName: '',
          pRole,
          pBat,
          pBowl,
          pNation,
          pPrevTeam: '',
          pOverseas,
          pSet,
          pBasePrice,
          pRegStatus,
          pAge: '',
          pDob: '',
          pVillage: '',
          pAddress: '',
          pPhone: '',
          pEmail: '',
          pEmergencyName: '',
          pEmergencyPhone: '',
        },
        null
      );
      setNotice(`Registered "${created.fullName}" (${created.playerCode}) with Admin-only PII isolation.`);
    });
  };

  const handlePdfOrCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeTournament) return;
    setError(null);
    setPdfWarning(null);
    setPdfParsing(true);
    setPdfFileName(file.name);
    try {
      const { parsePlayersFromPdf } = await import('../services/pdfImport');
      const result = await parsePlayersFromPdf(
        file,
        activeTournament.config.baseBidIncrement * 2,
        players
      );
      setPdfPreview(result.players);
      if (!result.hasTextLayer) {
        setPdfWarning(t.ocrUnavailableWarning);
      } else if (result.players.length === 0) {
        setPdfWarning(
          `Extracted ${result.linesExtracted} text lines from ${file.name}, but no delimited player rows matched (Name | Role | Nationality | BasePrice | Set).`
        );
      } else {
        setNotice(`Parsed ${result.players.length} rows from ${file.name}. Review and edit before importing.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File parsing failed.');
    } finally {
      setPdfParsing(false);
    }
  };

  const revalidatePreviewRow = (
    rows: ParsedPlayerImportRow[],
    index: number,
    updatedRow: ParsedPlayerImportRow
  ): ParsedPlayerImportRow[] => {
    const existingNames = new Set(players.map((p) => p.fullName.trim().toLowerCase()));
    const next = [...rows];
    next[index] = updatedRow;
    const seen = new Set<string>();
    return next.map((r) => {
      const check = detectPlayerRowWarningsAndDuplicates(r, existingNames, seen);
      seen.add(r.publicData.fullName.trim().toLowerCase());
      return { ...r, warnings: check.warnings, isDuplicate: check.isDuplicate };
    });
  };

  const handleConfirmImport = async () => {
    if (!profile || !activeTournament || pdfPreview.length === 0) return;
    await runAdminAction(async () => {
      const count = await bulkImportPlayers(activeTournament.id, pdfPreview, profile);
      setPdfPreview([]);
      setPdfFileName('');
      setPdfWarning(null);
      setNotice(`Imported ${count} players into ${activeTournament.name}.`);
    });
  };

  const handleBackupDownload = async () => {
    if (!profile || !activeTournament) return;
    await runAdminAction(async () => {
      const payload = await exportTournamentBackup(activeTournament.id, profile);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pitchpro-${activeTournament.shortName.toLowerCase()}-backup.json`;
      a.click();
      URL.revokeObjectURL(url);
    }, 'Validated tournament JSON backup downloaded.');
  };

  const updateTieBreakerPriority = (idx: number, value: TieBreakerCriterion) => {
    const arr = [...tCfg.tieBreakers];
    arr[idx] = value;
    setTCfg({ ...tCfg, tieBreakers: arr });
  };

  const currency = activeTournament?.config.currencyCode ?? 'CR';

  return (
    <div className="space-y-6">
      {/* Command Center Hero Banner */}
      <RoleHeroBanner
        compact
        kicker="ADMIN COMMAND CENTER"
        title="Tournament Operations & Governance"
        subtitle="Configure seasons, franchises, verified player vault, live auctions, match schedules, scoring locks, and full JSON backups."
        imageSrc={stadiumHeroImg}
        imageAlt="International cricket stadium broadcast floodlights"
        rightSlot={
          <div className="flex flex-wrap items-center gap-2.5">
            {tournaments.length > 0 && (
              <select
                value={selectedTournamentId}
                onChange={(e) => setSelectedTournamentId(e.target.value)}
                aria-label="Active tournament selector"
                className="min-h-[44px] rounded-xl border border-white/15 bg-[#050A14]/90 px-3.5 text-xs font-semibold text-white focus:border-[#D4AF37] focus:outline-none"
              >
                {tournaments.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.format})
                  </option>
                ))}
              </select>
            )}
            {activeTournament && (
              <button
                type="button"
                onClick={handleBackupDownload}
                disabled={busy}
                className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                {t.exportJson}
              </button>
            )}
          </div>
        }
      />

      {/* Section Navigation */}
      <nav
        aria-label="Admin sections"
        className="flex items-center gap-1.5 overflow-x-auto rounded-2xl broadcast-glass-obsidian p-1.5"
      >
        {(
          [
            ['overview', t.overview],
            ['settings', t.tournamentsConfig],
            ['franchises', `${t.franchisesUsers} (${pendingRequests.length})`],
            ['players', t.playersImport],
            ['auction', t.auctionControls],
            ['fixtures', t.matchesFixtures],
            ['reports', t.reportsBackup],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSection(key)}
            className={`min-h-[44px] shrink-0 rounded-xl px-4 py-2 text-xs font-semibold transition whitespace-nowrap ${
              section === key
                ? 'gold-metallic-btn'
                : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-4 py-3 text-sm text-[#F3D37A]">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="p-1 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {oneTimeSetupUrl && (
        <div className="flex flex-col gap-3 rounded-xl border border-emerald-400/35 bg-emerald-950/35 p-4 text-xs text-emerald-100 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <p className="font-semibold text-emerald-200">
              One-Time Password Setup Link for {oneTimeSetupUrl.email} (valid 24h)
            </p>
            <p className="truncate font-mono text-[11px] text-emerald-100/90">
              {oneTimeSetupUrl.url}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(oneTimeSetupUrl.url).then(() => {
                  setCopiedSetupUrl(true);
                });
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-3 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30"
            >
              {copiedSetupUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedSetupUrl ? 'Copied' : 'Copy Link'}
            </button>
            <button
              type="button"
              onClick={() => setOneTimeSetupUrl(null)}
              aria-label="Close setup link"
              className="p-1.5 text-emerald-200/80 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <DashboardSkeleton label={t.loading} />
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={section}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2 }}
            className="space-y-6"
          >
          {/* OVERVIEW */}
          {section === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <GlassPanel accent="gold" className="p-5">
                  <p className="text-xs text-slate-400">Seasons / Tournaments</p>
                  <p className="mt-2 font-mono-tabular text-2xl font-bold text-white">
                    <AnimatedNumber value={seasons.length} /> /{' '}
                    <AnimatedNumber value={tournaments.length} />
                  </p>
                  <p className="mt-1 text-xs text-slate-300">
                    {activeTournament ? `Active: ${activeTournament.shortName}` : 'None active'}
                  </p>
                </GlassPanel>
                <GlassPanel accent="obsidian" className="p-5">
                  <p className="text-xs text-slate-400">Franchises</p>
                  <p className="mt-2 font-mono-tabular text-2xl font-bold text-white">
                    <AnimatedNumber value={franchises.length} />
                  </p>
                  <p className="mt-1 text-xs text-slate-300">
                    Target {activeTournament?.config.franchiseCount ?? 8} teams
                  </p>
                </GlassPanel>
                <GlassPanel accent="obsidian" className="p-5">
                  <p className="text-xs text-slate-400">Player Pool</p>
                  <p className="mt-2 font-mono-tabular text-2xl font-bold text-white">
                    <AnimatedNumber value={players.length} />
                  </p>
                  <p className="mt-1 text-xs text-slate-300">
                    {players.filter((p) => p.auctionStatus === 'sold').length} sold ·{' '}
                    {players.filter((p) => p.registrationStatus === 'pending').length} pending review
                  </p>
                </GlassPanel>
                <GlassPanel accent="obsidian" className="p-5">
                  <p className="text-xs text-slate-400">Pending Role Requests</p>
                  <p className="mt-2 font-mono-tabular text-2xl font-bold text-[#F3D37A]">
                    <AnimatedNumber value={pendingRequests.length} />
                  </p>
                  <p className="mt-1 text-xs text-slate-300">{users.length} total accounts</p>
                </GlassPanel>
              </div>

              {!activeTournament ? (
                <EmptyState
                  icon={<Settings className="h-5 w-5" />}
                  title="Start by Creating a Season & Tournament"
                  description="No tournament exists in Realtime Database yet. Open Tournaments & Config to create your first season, ruleset, purse cap, and squad quotas."
                  actionLabel="Configure First Tournament"
                  onAction={() => setSection('settings')}
                />
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <GlassPanel accent="obsidian" className="lg:col-span-7 p-6">
                      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
                        <div>
                          <h2 className="font-display text-lg font-semibold text-white">
                            {activeTournament.name} · Governance Summary
                          </h2>
                          <p className="mt-1 text-xs text-slate-300">
                            {activeTournament.format} ·{' '}
                            {activeTournament.format === 'Test'
                              ? `${activeTournament.config.testConfig?.durationDays ?? 5}-Day (${activeTournament.config.testConfig?.oversPerDay ?? 90} ov/day)`
                              : `${activeTournament.config.oversPerInnings} Overs`}{' '}
                            · Squad={activeTournament.config.playingXI} ·{' '}
                            {activeTournament.config.auctionMode === 'direct_squad'
                              ? 'Direct Squad (No Auction) · '
                              : ''}
                            {activeTournament.isPublished ? 'Published to /live' : 'Private Draft'}
                          </p>
                        </div>
                        <label className="text-xs text-slate-300">
                          Lifecycle
                          <select
                            value={activeTournament.status}
                            disabled={busy}
                            onChange={(e) => {
                              if (!profile) return;
                              const nextStatus = e.target.value as TournamentStatus;
                              void runAdminAction(
                                () =>
                                  updateTournament(
                                    activeTournament.id,
                                    { status: nextStatus },
                                    profile
                                  ),
                                `Tournament status updated to ${formatRoleLabel(nextStatus)}.`
                              );
                            }}
                            className="ml-2 min-h-[40px] rounded-lg border border-white/15 bg-[#050A14] px-3 text-xs font-semibold text-[#F3D37A]"
                          >
                            <option value="draft">Draft (Private)</option>
                            <option value="registration">Registration</option>
                            {activeTournament.config.auctionMode !== 'direct_squad' && (
                              <option value="auction">Auction</option>
                            )}
                            <option value="live">Live Matches</option>
                            <option value="completed">Completed</option>
                            <option value="archived">Archived</option>
                          </select>
                        </label>
                      </div>

                      <div className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                        <div>
                          <p className="text-xs text-slate-400">Starting Purse</p>
                          <p className="mt-1 font-mono-tabular font-semibold text-white">
                            {formatCurrency(activeTournament.config.franchisePurseCap, currency)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-400">Squad Limits</p>
                          <p className="mt-1 font-mono-tabular font-semibold text-white">
                            {activeTournament.config.minSquadSize}–
                            {activeTournament.config.maxSquadSize}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-400">Points (W/L/T/NR)</p>
                          <p className="mt-1 font-mono-tabular font-semibold text-white">
                            {activeTournament.config.pointsWin}/{activeTournament.config.pointsLoss}/
                            {activeTournament.config.pointsTie}/{activeTournament.config.pointsNoResult}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-400">Super Over / All-Out NRR</p>
                          <p className="mt-1 font-semibold text-white">
                            {activeTournament.config.allowSuperOver ? 'SO On' : 'SO Off'} ·{' '}
                            {activeTournament.config.nrrAllOutRule ? 'Full Quota' : 'Actual'}
                          </p>
                        </div>
                      </div>
                    </GlassPanel>

                    {/* Public Tournament Announcements */}
                    <GlassPanel accent="obsidian" className="lg:col-span-5 p-6 space-y-3">
                      <div className="flex items-center gap-2">
                        <Bell className="h-4 w-4 text-[#D4AF37]" />
                        <h2 className="font-display text-base font-semibold text-white">
                          Broadcast {t.announcements}
                        </h2>
                      </div>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!profile || !annTitle.trim() || !annMessage.trim()) return;
                          void runAdminAction(async () => {
                            await createAnnouncement(
                              activeTournament.id,
                              { title: annTitle, message: annMessage, priority: annPriority },
                              profile
                            );
                            setAnnTitle('');
                            setAnnMessage('');
                          }, 'Announcement published to Public Portal.');
                        }}
                        className="space-y-2"
                      >
                        <div className="flex gap-2">
                          <input
                            type="text"
                            required
                            value={annTitle}
                            onChange={(e) => setAnnTitle(e.target.value)}
                            placeholder="Announcement title"
                            className="flex-1 min-h-[38px] rounded-xl border border-white/15 bg-[#050A14] px-3 text-xs text-white"
                          />
                          <select
                            value={annPriority}
                            onChange={(e) => setAnnPriority(e.target.value as 'info' | 'important')}
                            className="min-h-[38px] rounded-xl border border-white/15 bg-[#050A14] px-2.5 text-xs text-white"
                          >
                            <option value="info">Info</option>
                            <option value="important">Important</option>
                          </select>
                        </div>
                        <textarea
                          rows={2}
                          required
                          value={annMessage}
                          onChange={(e) => setAnnMessage(e.target.value)}
                          placeholder="Public schedule or auction bulletin..."
                          className="w-full rounded-xl border border-white/15 bg-[#050A14] p-2.5 text-xs text-white"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="gold-metallic-btn min-h-[40px] rounded-xl px-4 text-xs font-semibold disabled:opacity-50"
                        >
                          Publish Bulletin
                        </button>
                      </form>
                      {announcements.length > 0 && (
                        <div className="max-h-32 space-y-1.5 overflow-y-auto pt-1">
                          {announcements.map((a) => (
                            <div
                              key={a.id}
                              className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs"
                            >
                              <span className="truncate text-white">
                                <strong className="text-[#F3D37A]">{a.title}:</strong> {a.message}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  profile &&
                                  void runAdminAction(
                                    () => deleteAnnouncement(activeTournament.id, a.id, profile),
                                    'Removed announcement.'
                                  )
                                }
                                className="ml-2 text-slate-400 hover:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </GlassPanel>
                  </div>

                  {franchises.length > 0 && (
                    <GlassPanel accent="obsidian" className="p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h2 className="font-display text-lg font-semibold text-white">
                            League Purse Utilization Overview
                          </h2>
                          <p className="text-xs text-slate-400">
                            Real-time franchise purse expenditure and remaining auction headroom.
                          </p>
                        </div>
                        <span className="font-mono-tabular text-xs font-semibold text-[#F3D37A]">
                          {franchises.length} Franchises Active
                        </span>
                      </div>
                      <PurseAllocationChart
                        items={franchises.map((f) => ({
                          label: `${f.name} (${f.shortCode})`,
                          sublabel: `${Object.keys(squadsByFranchise[f.id] ?? {}).length}/${f.maxSquadSize} squad`,
                          spent: Math.max(0, f.purseTotal - f.purseRemaining),
                          remaining: f.purseRemaining,
                          cap: f.purseTotal,
                        }))}
                        formatVal={(val) => formatCurrency(val, currency)}
                      />
                    </GlassPanel>
                  )}
                </>
              )}
            </div>
          )}

          {/* TOURNAMENTS & COMPLETE CONFIGURATION */}
          {section === 'settings' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <GlassPanel accent="obsidian" className="lg:col-span-4 p-6">
                <h2 className="font-display text-lg font-semibold text-white">Create Season</h2>
                <form onSubmit={handleCreateSeason} className="mt-4 space-y-3">
                  <label className="block text-xs font-medium text-slate-300">
                    Season Name
                    <input
                      type="text"
                      required
                      value={seasonName}
                      onChange={(e) => setSeasonName(e.target.value)}
                      placeholder="Season 2026"
                      className="mt-1.5 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#050A14] px-3.5 text-sm text-white"
                    />
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="block text-xs text-slate-300">
                      Year
                      <input
                        type="number"
                        required
                        value={seasonYear}
                        onChange={(e) => setSeasonYear(Number(e.target.value))}
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#050A14] px-2.5 text-xs text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-xs text-slate-300">
                      Start
                      <input
                        type="date"
                        required
                        value={seasonStart}
                        onChange={(e) => setSeasonStart(e.target.value)}
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#050A14] px-2 text-xs text-white"
                      />
                    </label>
                    <label className="block text-xs text-slate-300">
                      End
                      <input
                        type="date"
                        required
                        value={seasonEnd}
                        onChange={(e) => setSeasonEnd(e.target.value)}
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#050A14] px-2 text-xs text-white"
                      />
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" /> Add Season
                  </button>
                </form>

                <div className="mt-6 border-t border-white/10 pt-4 space-y-2">
                  <p className="text-xs font-semibold text-slate-300">Configured Seasons</p>
                  {seasons.length === 0 ? (
                    <p className="text-xs text-slate-400">No seasons created yet.</p>
                  ) : (
                    seasons.map((s) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-xs"
                      >
                        <span className="font-medium text-white">
                          {s.name} ({s.year})
                        </span>
                        <span className="text-slate-400 font-mono-tabular">
                          {s.startDate} → {s.endDate}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </GlassPanel>

              <GlassPanel accent="gold" className="lg:col-span-8 p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1.5">
                    <h2 className="font-display text-lg font-semibold text-white">
                      {tMode === 'edit' && activeTournament
                        ? `Edit Tournament Rules: ${activeTournament.name}`
                        : 'Create & Configure Tournament'}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <AutoSaveStatusBadge
                        state={tourneyDraft.syncState}
                        lastSavedAt={tourneyDraft.lastSavedAt}
                        detail={tourneyDraft.statusDetail}
                        onRetry={() => void tourneyDraft.commitNow(false)}
                      />
                      {tourneyDraft.hasRestorableDraft && tourneyDraft.syncState !== 'saving' && (
                        <>
                          <button
                            type="button"
                            onClick={() => tourneyDraft.restoreSavedDraft()}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-2.5 text-[11px] font-semibold text-[#F3D37A] hover:bg-[#D4AF37]/20"
                          >
                            <RotateCcw className="h-3 w-3" /> Restore Draft
                          </button>
                          <button
                            type="button"
                            onClick={() => tourneyDraft.discardDraft()}
                            className="min-h-[30px] rounded-lg border border-white/15 bg-white/5 px-2.5 text-[11px] font-medium text-slate-300 hover:text-white"
                          >
                            Discard
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex rounded-xl border border-white/15 bg-[#050A14] p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setTMode('create');
                        setTName('');
                        setTShortName('');
                        setTCfg(DEFAULT_TOURNAMENT_CONFIG);
                      }}
                      className={`min-h-[36px] rounded-lg px-3 py-1.5 font-semibold whitespace-nowrap ${
                        tMode === 'create' ? 'gold-metallic-btn' : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      New Tournament
                    </button>
                    {activeTournament && (
                      <button
                        type="button"
                        onClick={() => {
                          lastLoadedEditRef.current = '';
                          setTMode('edit');
                        }}
                        className={`min-h-[36px] rounded-lg px-3 py-1.5 font-semibold whitespace-nowrap ${
                          tMode === 'edit' ? 'gold-metallic-btn' : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Edit Active
                      </button>
                    )}
                  </div>
                </div>

                {tourneyDraft.syncState === 'conflict' && activeTournament && (
                  <div
                    role="alert"
                    className="flex flex-col gap-3 rounded-xl border border-rose-500/40 bg-rose-950/45 p-3.5 text-xs text-rose-100 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-rose-300 mt-0.5" />
                      <div>
                        <p className="font-semibold text-white">
                          Configuration Version Conflict Detected
                        </p>
                        <p className="mt-0.5 text-rose-200/90">
                          Another session updated {activeTournament.shortName} on Realtime Database.
                          Choose whether to load the server version or force apply your local edits.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const norm = normalizeTournamentConfig(activeTournament.config);
                          setTName(activeTournament.name);
                          setTShortName(activeTournament.shortName);
                          setTFormat(activeTournament.format);
                          setTVenueCity(activeTournament.venueCity);
                          setTSeasonId(activeTournament.seasonId);
                          setTCfg(norm);
                          tourneyDraft.markCleanBaseline(
                            {
                              tName: activeTournament.name,
                              tShortName: activeTournament.shortName,
                              tFormat: activeTournament.format,
                              tVenueCity: activeTournament.venueCity,
                              tSeasonId: activeTournament.seasonId,
                              tCfg: norm,
                            },
                            activeTournament.updatedAt ?? null
                          );
                        }}
                        className="min-h-[36px] rounded-lg border border-white/20 bg-white/10 px-3 font-semibold text-white hover:bg-white/15"
                      >
                        Reload Server Version
                      </button>
                      <button
                        type="button"
                        onClick={() => void tourneyDraft.commitNow(true)}
                        className="min-h-[36px] rounded-lg border border-rose-300/40 bg-rose-500/25 px-3 font-semibold text-white hover:bg-rose-500/35"
                      >
                        Force Apply Local Draft
                      </button>
                    </div>
                  </div>
                )}

                <form onSubmit={handleSaveTournament} className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <label className="sm:col-span-2 block text-slate-300">
                      Tournament Title
                      <input
                        type="text"
                        required
                        value={tName}
                        onChange={(e) => setTName(e.target.value)}
                        placeholder="Premier Cricket Championship"
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Code
                      <input
                        type="text"
                        required
                        maxLength={8}
                        value={tShortName}
                        onChange={(e) => setTShortName(e.target.value)}
                        placeholder="PCC26"
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white uppercase"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Host City
                      <input
                        type="text"
                        required
                        value={tVenueCity}
                        onChange={(e) => setTVenueCity(e.target.value)}
                        placeholder="Guwahati"
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                      />
                    </label>
                  </div>

                  {/* Format, Squads & Playing XI */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <label className="block text-slate-300">
                      Match Format
                      <select
                        value={tFormat}
                        onChange={(e) => {
                          const nextFmt = e.target.value as TournamentFormat;
                          setTFormat(nextFmt);
                          if (nextFmt === 'Test') {
                            setTCfg((prev) => ({
                              ...prev,
                              oversPerInnings: 90,
                              powerplayOvers: 0,
                              maxOversPerBowler: 90,
                              pointsWin: 12,
                              pointsTie: 6,
                              pointsNoResult: 4,
                              testConfig: normalizeTestMatchConfig({
                                durationDays: tTestDays,
                                inningsPerTeam: tTestInningsPerTeam,
                                followOnEnabled: tTestFollowOnEnabled,
                                followOnMarginRuns: tTestFollowOnMargin,
                                allowDeclaration: tTestAllowDeclaration,
                                oversPerDay: tTestOversPerDay,
                                newBallAfterOvers: tTestNewBallOvers,
                                drawOnTimeExpiry: true,
                              }),
                            }));
                          } else if (nextFmt === 'T20' || nextFmt === 'T10' || nextFmt === 'ODI') {
                            const preset =
                              nextFmt === 'T10'
                                ? { overs: 10, pp: 3, maxBowl: 2 }
                                : nextFmt === 'ODI'
                                  ? { overs: 50, pp: 10, maxBowl: 10 }
                                  : { overs: 20, pp: 6, maxBowl: 4 };
                            setTCfg((prev) => ({
                              ...prev,
                              oversPerInnings: preset.overs,
                              powerplayOvers: preset.pp,
                              maxOversPerBowler: preset.maxBowl,
                              pointsWin: 2,
                              pointsTie: 1,
                              pointsNoResult: 1,
                              testConfig: null,
                            }));
                          }
                        }}
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white"
                      >
                        <option value="T20">T20</option>
                        <option value="T10">T10</option>
                        <option value="ODI">ODI</option>
                        <option value="Test">Test Match</option>
                        <option value="Custom">Custom</option>
                      </select>
                    </label>
                    <label className="block text-slate-300">
                      Schedule Format
                      <select
                        value={tCfg.scheduleFormat}
                        onChange={(e) =>
                          setTCfg({
                            ...tCfg,
                            scheduleFormat: e.target.value as TournamentScheduleFormat,
                          })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white"
                      >
                        <option value="single_round_robin">Single Round-Robin</option>
                        <option value="double_round_robin">Double Round-Robin</option>
                        <option value="knockout">Knockout</option>
                        <option value="league_playoffs">League + Playoffs</option>
                        <option value="custom">Custom</option>
                      </select>
                    </label>
                    <label className="block text-slate-300">
                      Franchises
                      <input
                        type="number"
                        min={2}
                        max={24}
                        value={tCfg.franchiseCount}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, franchiseCount: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Playing Squad Size
                      <input
                        type="number"
                        min={5}
                        max={15}
                        value={tCfg.playingXI}
                        onChange={(e) => setTCfg({ ...tCfg, playingXI: Number(e.target.value) })}
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Playoff Teams
                      <input
                        type="number"
                        min={2}
                        max={8}
                        value={tCfg.playoffQualifiers}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, playoffQualifiers: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white font-mono-tabular"
                      />
                    </label>
                  </div>

                  {/* Test Match Multi-Day Configuration Panel */}
                  {(tFormat === 'Test' || Boolean(tCfg.testConfig)) && (
                    <div className="rounded-xl border border-[#D4AF37]/30 bg-[#0B162C]/70 p-4 space-y-3">
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#F2CF66]">
                        <Shield className="h-4 w-4" /> Test Match Multi-Day Configuration
                      </div>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                        <label className="block text-slate-300">
                          Duration (Days)
                          <select
                            value={tTestDays}
                            onChange={(e) => {
                              const d = Number(e.target.value);
                              setTTestDays(d);
                              setTCfg((prev) => ({
                                ...prev,
                                testConfig: normalizeTestMatchConfig({
                                  ...(prev.testConfig ?? {}),
                                  durationDays: d,
                                }),
                              }));
                            }}
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white"
                          >
                            <option value={1}>1 Day</option>
                            <option value={2}>2 Days</option>
                            <option value={3}>3 Days</option>
                            <option value={4}>4 Days</option>
                            <option value={5}>5 Days (Standard)</option>
                          </select>
                        </label>
                        <label className="block text-slate-300">
                          Overs / Day
                          <input
                            type="number"
                            min={10}
                            max={150}
                            value={tTestOversPerDay}
                            onChange={(e) => {
                              const o = Number(e.target.value);
                              setTTestOversPerDay(o);
                              setTCfg((prev) => ({
                                ...prev,
                                oversPerInnings: o,
                                maxOversPerBowler: o,
                                testConfig: normalizeTestMatchConfig({
                                  ...(prev.testConfig ?? {}),
                                  oversPerDay: o,
                                }),
                              }));
                            }}
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                          />
                        </label>
                        <label className="block text-slate-300">
                          Innings / Team
                          <select
                            value={tTestInningsPerTeam}
                            onChange={(e) => {
                              const inn: 1 | 2 = Number(e.target.value) === 1 ? 1 : 2;
                              setTTestInningsPerTeam(inn);
                              setTCfg((prev) => ({
                                ...prev,
                                testConfig: normalizeTestMatchConfig({
                                  ...(prev.testConfig ?? {}),
                                  inningsPerTeam: inn,
                                }),
                              }));
                            }}
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                          >
                            <option value={2}>2 Innings / Team</option>
                            <option value={1}>1 Innings / Team</option>
                          </select>
                        </label>
                        <label className="block text-slate-300">
                          Follow-On Lead
                          <input
                            type="number"
                            min={1}
                            max={500}
                            value={tTestFollowOnMargin}
                            onChange={(e) => {
                              const fo = Number(e.target.value);
                              setTTestFollowOnMargin(fo);
                              setTCfg((prev) => ({
                                ...prev,
                                testConfig: normalizeTestMatchConfig({
                                  ...(prev.testConfig ?? {}),
                                  followOnMarginRuns: fo,
                                }),
                              }));
                            }}
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                          />
                        </label>
                        <label className="block text-slate-300">
                          New Ball (Overs)
                          <input
                            type="number"
                            min={10}
                            max={150}
                            value={tTestNewBallOvers}
                            onChange={(e) => {
                              const nb = Number(e.target.value);
                              setTTestNewBallOvers(nb);
                              setTCfg((prev) => ({
                                ...prev,
                                testConfig: normalizeTestMatchConfig({
                                  ...(prev.testConfig ?? {}),
                                  newBallAfterOvers: nb,
                                }),
                              }));
                            }}
                            className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                          />
                        </label>
                        <div className="flex flex-col justify-end gap-1.5">
                          <label className="flex items-center gap-2 text-slate-200 min-h-[24px]">
                            <input
                              type="checkbox"
                              checked={tTestAllowDeclaration}
                              onChange={(e) => {
                                const ad = e.target.checked;
                                setTTestAllowDeclaration(ad);
                                setTCfg((prev) => ({
                                  ...prev,
                                  testConfig: normalizeTestMatchConfig({
                                    ...(prev.testConfig ?? {}),
                                    allowDeclaration: ad,
                                  }),
                                }));
                              }}
                              className="h-4 w-4 accent-[#D4AF37]"
                            />
                            Allow Declaration
                          </label>
                          <label className="flex items-center gap-2 text-slate-200 min-h-[24px]">
                            <input
                              type="checkbox"
                              checked={tTestFollowOnEnabled}
                              onChange={(e) => {
                                const foEnabled = e.target.checked;
                                setTTestFollowOnEnabled(foEnabled);
                                setTCfg((prev) => ({
                                  ...prev,
                                  testConfig: normalizeTestMatchConfig({
                                    ...(prev.testConfig ?? {}),
                                    followOnEnabled: foEnabled,
                                  }),
                                }));
                              }}
                              className="h-4 w-4 accent-[#D4AF37]"
                            />
                            Follow-On Rule
                          </label>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Test matches feature up to 4 innings, captain declarations, follow-on enforcement, and standard WTC points (Win 12, Tie 6, Draw 4, Loss 0). Fixture generator allocates {tTestDays} calendar day(s) per match.
                      </p>
                    </div>
                  )}

                  {/* Overs, Points & NRR */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                    <label className="block text-slate-300">
                      {tFormat === 'Test' ? 'Overs / Day Cap' : 'Overs'}
                      <input
                        type="number"
                        min={1}
                        max={tFormat === 'Test' ? 450 : 100}
                        value={tCfg.oversPerInnings}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, oversPerInnings: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Powerplay
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={tCfg.powerplayOvers}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, powerplayOvers: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      {tFormat === 'Test' ? 'Bowler Cap (Unlimited)' : 'Max/Bowler'}
                      <input
                        type="number"
                        min={1}
                        max={tFormat === 'Test' ? 450 : 50}
                        value={tCfg.maxOversPerBowler}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, maxOversPerBowler: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Win / Loss Pts
                      <div className="mt-1 flex gap-1">
                        <input
                          type="number"
                          value={tCfg.pointsWin}
                          onChange={(e) => setTCfg({ ...tCfg, pointsWin: Number(e.target.value) })}
                          className="w-1/2 min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white font-mono-tabular"
                        />
                        <input
                          type="number"
                          value={tCfg.pointsLoss}
                          onChange={(e) =>
                            setTCfg({ ...tCfg, pointsLoss: Number(e.target.value) })
                          }
                          className="w-1/2 min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white font-mono-tabular"
                        />
                      </div>
                    </label>
                    <label className="block text-slate-300">
                      Tie / NR Pts
                      <div className="mt-1 flex gap-1">
                        <input
                          type="number"
                          value={tCfg.pointsTie}
                          onChange={(e) => setTCfg({ ...tCfg, pointsTie: Number(e.target.value) })}
                          className="w-1/2 min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white font-mono-tabular"
                        />
                        <input
                          type="number"
                          value={tCfg.pointsNoResult}
                          onChange={(e) =>
                            setTCfg({ ...tCfg, pointsNoResult: Number(e.target.value) })
                          }
                          className="w-1/2 min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white font-mono-tabular"
                        />
                      </div>
                    </label>
                    <label className="block text-slate-300">
                      Currency
                      <select
                        value={tCfg.currencyCode}
                        onChange={(e) => setTCfg({ ...tCfg, currencyCode: e.target.value })}
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white"
                      >
                        <option value="CR">CR (Credits)</option>
                        <option value="INR">INR</option>
                        <option value="USD">USD</option>
                        <option value="GBP">GBP</option>
                      </select>
                    </label>
                  </div>

                  {/* Auction, Purse & Retention */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <label className="block text-slate-300">
                      Auction Mode
                      <select
                        value={tCfg.auctionMode}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, auctionMode: e.target.value as AuctionMode })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white"
                      >
                        <option value="open_auction">Open Auction</option>
                        <option value="draft">Draft</option>
                        <option value="hybrid">Hybrid</option>
                        <option value="direct_squad">Direct Squad Assignment (No Auction)</option>
                      </select>
                    </label>
                    <label className="block text-slate-300">
                      Starting Purse
                      <input
                        type="number"
                        min={1000}
                        step={1000}
                        value={tCfg.franchisePurseCap}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, franchisePurseCap: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Bid Increment
                      <input
                        type="number"
                        min={100}
                        step={500}
                        value={tCfg.baseBidIncrement}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, baseBidIncrement: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Countdown (s)
                      <input
                        type="number"
                        min={5}
                        max={180}
                        value={tCfg.bidCountdownSeconds}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, bidCountdownSeconds: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Min / Max Squad
                      <div className="mt-1 flex gap-1">
                        <input
                          type="number"
                          min={5}
                          value={tCfg.minSquadSize}
                          onChange={(e) =>
                            setTCfg({ ...tCfg, minSquadSize: Number(e.target.value) })
                          }
                          className="w-1/2 min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white font-mono-tabular"
                        />
                        <input
                          type="number"
                          min={11}
                          value={tCfg.maxSquadSize}
                          onChange={(e) =>
                            setTCfg({ ...tCfg, maxSquadSize: Number(e.target.value) })
                          }
                          className="w-1/2 min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white font-mono-tabular"
                        />
                      </div>
                    </label>
                  </div>

                  {/* Role Quotas & Extras */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 rounded-xl border border-white/10 bg-[#060D1A]/60 p-3">
                    <label className="block text-slate-300">
                      Quota: Batter
                      <input
                        type="number"
                        min={0}
                        value={tCfg.roleQuotas.batter}
                        onChange={(e) =>
                          setTCfg({
                            ...tCfg,
                            roleQuotas: { ...tCfg.roleQuotas, batter: Number(e.target.value) },
                          })
                        }
                        className="mt-1 w-full min-h-[36px] rounded-lg border border-white/15 bg-[#0B162C] px-2 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Quota: Bowler
                      <input
                        type="number"
                        min={0}
                        value={tCfg.roleQuotas.bowler}
                        onChange={(e) =>
                          setTCfg({
                            ...tCfg,
                            roleQuotas: { ...tCfg.roleQuotas, bowler: Number(e.target.value) },
                          })
                        }
                        className="mt-1 w-full min-h-[36px] rounded-lg border border-white/15 bg-[#0B162C] px-2 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Quota: All-Rounder
                      <input
                        type="number"
                        min={0}
                        value={tCfg.roleQuotas.all_rounder}
                        onChange={(e) =>
                          setTCfg({
                            ...tCfg,
                            roleQuotas: {
                              ...tCfg.roleQuotas,
                              all_rounder: Number(e.target.value),
                            },
                          })
                        }
                        className="mt-1 w-full min-h-[36px] rounded-lg border border-white/15 bg-[#0B162C] px-2 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Quota: WK
                      <input
                        type="number"
                        min={0}
                        value={tCfg.roleQuotas.wicket_keeper}
                        onChange={(e) =>
                          setTCfg({
                            ...tCfg,
                            roleQuotas: {
                              ...tCfg.roleQuotas,
                              wicket_keeper: Number(e.target.value),
                            },
                          })
                        }
                        className="mt-1 w-full min-h-[36px] rounded-lg border border-white/15 bg-[#0B162C] px-2 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Max Overseas
                      <input
                        type="number"
                        min={0}
                        value={tCfg.maxOverseasPlayers}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, maxOverseasPlayers: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[36px] rounded-lg border border-white/15 bg-[#0B162C] px-2 text-white font-mono-tabular"
                      />
                    </label>
                    <label className="block text-slate-300">
                      Max Retentions
                      <input
                        type="number"
                        min={0}
                        value={tCfg.maxRetentionsPerFranchise}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, maxRetentionsPerFranchise: Number(e.target.value) })
                        }
                        className="mt-1 w-full min-h-[36px] rounded-lg border border-white/15 bg-[#0B162C] px-2 text-white font-mono-tabular"
                      />
                    </label>
                  </div>

                  {/* Extras, Tie-Breakers & Feature Toggles */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tCfg.allowPlayerRetention}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, allowPlayerRetention: e.target.checked })
                        }
                        className="h-4 w-4 accent-[#D4AF37]"
                      />
                      Allow Retention
                    </label>
                    <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tCfg.allowUnsoldReentry}
                        onChange={(e) =>
                          setTCfg({ ...tCfg, allowUnsoldReentry: e.target.checked })
                        }
                        className="h-4 w-4 accent-[#D4AF37]"
                      />
                      Unsold Re-Entry
                    </label>
                    <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tCfg.allowSuperOver}
                        onChange={(e) => setTCfg({ ...tCfg, allowSuperOver: e.target.checked })}
                        className="h-4 w-4 accent-[#D4AF37]"
                      />
                      Allow Super Over
                    </label>
                    <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tCfg.nrrAllOutRule}
                        onChange={(e) => setTCfg({ ...tCfg, nrrAllOutRule: e.target.checked })}
                        className="h-4 w-4 accent-[#D4AF37]"
                      />
                      All-Out Full-Quota NRR
                    </label>
                    <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tCfg.allowImpactPlayer}
                        onChange={(e) => setTCfg({ ...tCfg, allowImpactPlayer: e.target.checked })}
                        className="h-4 w-4 accent-[#D4AF37]"
                      />
                      Allow Impact Player
                    </label>
                    <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tCfg.extrasConfig.reballWide}
                        onChange={(e) =>
                          setTCfg({
                            ...tCfg,
                            extrasConfig: { ...tCfg.extrasConfig, reballWide: e.target.checked },
                          })
                        }
                        className="h-4 w-4 accent-[#D4AF37]"
                      />
                      Re-ball on Wide
                    </label>
                    <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tCfg.extrasConfig.reballNoBall}
                        onChange={(e) =>
                          setTCfg({
                            ...tCfg,
                            extrasConfig: { ...tCfg.extrasConfig, reballNoBall: e.target.checked },
                          })
                        }
                        className="h-4 w-4 accent-[#D4AF37]"
                      />
                      Re-ball on No-Ball
                    </label>
                    <label className="block text-slate-300">
                      Tie-Breaker #1 / #2
                      <div className="mt-1 flex gap-1">
                        {[0, 1].map((idx) => (
                          <select
                            key={idx}
                            value={tCfg.tieBreakers[idx] ?? 'points'}
                            onChange={(e) =>
                              updateTieBreakerPriority(idx, e.target.value as TieBreakerCriterion)
                            }
                            className="w-1/2 min-h-[34px] rounded-lg border border-white/15 bg-[#060D1A] px-1 text-[11px] text-white"
                          >
                            <option value="points">Points</option>
                            <option value="wins">Wins</option>
                            <option value="net_run_rate">NRR</option>
                            <option value="head_to_head">H2H</option>
                          </select>
                        ))}
                      </div>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-6 text-sm font-semibold whitespace-nowrap disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    {tMode === 'edit' ? 'Save Ruleset Updates' : 'Create Tournament'}
                  </button>
                </form>
              </GlassPanel>
            </div>
          )}

          {/* FRANCHISES, ADMIN INVITE & USER GOVERNANCE */}
          {section === 'franchises' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <GlassPanel accent="obsidian" className="lg:col-span-5 p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-lg font-semibold text-white">
                      Register Franchise
                    </h2>
                    {franchiseDraft.hasRestorableDraft && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <AutoSaveStatusBadge
                          state={franchiseDraft.syncState}
                          detail="Draft kept locally"
                        />
                        <button
                          type="button"
                          onClick={() => franchiseDraft.restoreSavedDraft()}
                          className="min-h-[30px] rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-2 text-[11px] font-semibold text-[#F3D37A]"
                        >
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => franchiseDraft.discardDraft()}
                          className="min-h-[30px] rounded-lg border border-white/15 bg-white/5 px-2 text-[11px] text-slate-300 hover:text-white"
                        >
                          Discard
                        </button>
                      </div>
                    )}
                  </div>
                  {!activeTournament ? (
                    <p className="mt-3 text-sm text-slate-300">
                      Create a tournament first to register franchises.
                    </p>
                  ) : (
                    <form onSubmit={handleCreateFranchise} className="mt-4 space-y-3">
                      <label className="block text-xs font-medium text-slate-300">
                        Franchise Name
                        <input
                          type="text"
                          required
                          value={fName}
                          onChange={(e) => setFName(e.target.value)}
                          placeholder="Assam Royals"
                          className="mt-1 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3.5 text-sm text-white"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block text-xs font-medium text-slate-300">
                          Short Code
                          <input
                            type="text"
                            required
                            maxLength={5}
                            value={fCode}
                            onChange={(e) => setFCode(e.target.value)}
                            placeholder="ASR"
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-sm text-white uppercase"
                          />
                        </label>
                        <label className="block text-xs font-medium text-slate-300">
                          Home City
                          <input
                            type="text"
                            required
                            value={fCity}
                            onChange={(e) => setFCity(e.target.value)}
                            placeholder="Guwahati"
                            className="mt-1 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-sm text-white"
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block text-xs text-slate-300">
                          Primary Color
                          <input
                            type="color"
                            value={fPrimaryColor}
                            onChange={(e) => setFPrimaryColor(e.target.value)}
                            className="mt-1 h-10 w-full rounded-xl border border-white/15 bg-[#060D1A] p-1"
                          />
                        </label>
                        <label className="block text-xs text-slate-300">
                          Secondary Color
                          <input
                            type="color"
                            value={fSecondaryColor}
                            onChange={(e) => setFSecondaryColor(e.target.value)}
                            className="mt-1 h-10 w-full rounded-xl border border-white/15 bg-[#060D1A] p-1"
                          />
                        </label>
                      </div>
                      <button
                        type="submit"
                        disabled={busy}
                        className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                      >
                        <Plus className="h-4 w-4" /> Add Franchise
                      </button>
                    </form>
                  )}
                </GlassPanel>

                <GlassPanel accent="obsidian" className="lg:col-span-7 p-6">
                  <h2 className="font-display text-lg font-semibold text-white">
                    Registered Franchises ({franchises.length})
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Public franchise profiles live at <code className="text-[#F2CF66]">/franchises</code>; owner membership is isolated in <code className="text-[#F2CF66]">/franchiseMembers</code>.
                  </p>
                  <div className="mt-4">
                    {franchises.length === 0 ? (
                      <EmptyState
                        icon={<Users className="h-5 w-5" />}
                        title="No Franchises Registered"
                        description="Add franchises to allocate purse caps and assign multiple owners."
                      />
                    ) : (
                      <div className="space-y-3">
                        {franchises.map((f) => {
                          const memberCount = Object.keys(franchiseMembersMap[f.id] ?? {}).length;
                          return (
                            <div
                              key={f.id}
                              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3"
                            >
                              <div className="flex items-center gap-3">
                                <span
                                  className="h-8 w-8 rounded-lg border border-white/20"
                                  style={{ backgroundColor: f.primaryColor }}
                                />
                                <div>
                                  <p className="font-semibold text-white">
                                    {f.name} ({f.shortCode})
                                  </p>
                                  <p className="text-xs text-slate-400">
                                    {f.city} · {memberCount} authorized owner(s) · Purse{' '}
                                    {formatCurrency(f.purseRemaining, currency)}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  if (!profile || !activeTournament) return;
                                  void runAdminAction(
                                    () =>
                                      removeFranchise(
                                        activeTournament.id,
                                        f.id,
                                        f.name,
                                        profile
                                      ),
                                    `Removed franchise ${f.name}.`
                                  );
                                }}
                                aria-label={`Remove ${f.name}`}
                                className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </GlassPanel>
              </div>

              {/* DIRECT SQUAD BUILDER (NON-AUCTION ROSTER MANAGEMENT) */}
              {activeTournament && (
                <GlassPanel accent="gold" className="p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <Users className="h-5 w-5 text-[#D4AF37]" />
                        <h2 className="font-display text-lg font-semibold text-white">
                          Direct Squad Builder (Non-Auction Roster Management)
                        </h2>
                      </div>
                      <p className="mt-1 text-xs text-slate-300">
                        Assign registered players directly into franchise rosters without bidding or purse restrictions. Required for non-auction tournaments, Test series, and friendly leagues.
                      </p>
                    </div>
                    {activeTournament.config.auctionMode === 'direct_squad' && (
                      <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-400">
                        Direct Squad Mode Active (Auction Skipped)
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-12 rounded-xl border border-white/10 bg-[#060D1A]/70 p-4">
                    <div className="sm:col-span-5">
                      <label className="block text-xs font-medium text-slate-300">
                        Select Player from Pool
                        <select
                          value={directAssignPlayerId}
                          onChange={(e) => setDirectAssignPlayerId(e.target.value)}
                          className="mt-1 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-sm text-white"
                        >
                          <option value="">
                            -- Choose Available Player ({unassignedPlayers.length} unassigned) --
                          </option>
                          {unassignedPlayers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.fullName} ({formatRoleLabel(p.role)} · {p.nationality} · Base:{' '}
                              {formatCurrency(p.basePrice, currency)})
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-slate-300">
                        Target Franchise
                        <select
                          value={directAssignFranchiseId}
                          onChange={(e) => setDirectAssignFranchiseId(e.target.value)}
                          className="mt-1 w-full min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-sm text-white"
                        >
                          <option value="">-- Choose Franchise --</option>
                          {franchises.map((f) => {
                            const currentSquadCount = Object.keys(
                              squadsByFranchise[f.id] ?? {}
                            ).length;
                            return (
                              <option key={f.id} value={f.id}>
                                {f.name} ({f.shortCode}) — {currentSquadCount} player(s)
                              </option>
                            );
                          })}
                        </select>
                      </label>
                    </div>

                    <div className="sm:col-span-3 flex items-end">
                      <button
                        type="button"
                        disabled={busy || !directAssignPlayerId || !directAssignFranchiseId}
                        onClick={handleDirectSquadAssign}
                        className="gold-metallic-btn w-full min-h-[42px] rounded-xl text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                      >
                        <Plus className="inline h-4 w-4 mr-1" /> Assign to Squad
                      </button>
                    </div>
                  </div>

                  {/* Current Rosters by Franchise */}
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {franchises.map((f) => {
                      const squadEntries = Object.values(squadsByFranchise[f.id] ?? {});
                      return (
                        <div
                          key={f.id}
                          className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3"
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-4 w-4 rounded-full border border-white/20"
                                style={{ backgroundColor: f.primaryColor }}
                              />
                              <span className="font-semibold text-white">
                                {f.name} ({f.shortCode})
                              </span>
                            </div>
                            <span className="text-xs text-[#F2CF66] font-mono-tabular">
                              {squadEntries.length} player(s) (Playing Squad: {activeTournament.config.playingXI})
                            </span>
                          </div>

                          {squadEntries.length === 0 ? (
                            <p className="text-xs text-slate-500 italic">No players assigned yet.</p>
                          ) : (
                            <div className="max-h-52 overflow-y-auto divide-y divide-white/[0.06] text-xs">
                              {squadEntries.map((entry) => {
                                const playerObj = playerMap.get(entry.playerId);
                                const pNameDisplay = playerObj?.fullName ?? entry.playerId;
                                return (
                                  <div
                                    key={entry.playerId}
                                    className="flex items-center justify-between py-2"
                                  >
                                    <div>
                                      <p className="font-medium text-white">{pNameDisplay}</p>
                                      <p className="text-[11px] text-slate-400">
                                        {playerObj ? formatRoleLabel(playerObj.role) : 'Player'} ·{' '}
                                        {entry.acquisitionType === 'direct'
                                          ? 'Direct Squad Assignment'
                                          : entry.acquisitionType}
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        handleRemoveFromSquad(f.id, entry.playerId, pNameDisplay)
                                      }
                                      className="rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                                    >
                                      Remove
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </GlassPanel>
              )}

              {/* Admin-Managed Account Creation & Password-Setup Invite */}
              <GlassPanel accent="gold" className="p-6 space-y-3">
                <div className="flex items-center gap-2">
                  <UserPlus className="h-5 w-5 text-[#D4AF37]" />
                  <div>
                    <h2 className="font-display text-lg font-semibold text-white">
                      Admin Invite / Create User Account
                    </h2>
                    <p className="text-xs text-slate-300">
                      {authMode === 'built_in_server'
                        ? 'Creates an account on PitchPro Server and generates a 24-hour one-time password setup link without signing you out. No default passwords are stored.'
                        : 'Provisions a Firebase Auth account via an isolated temporary session and sends a private password-setup email without signing you out. No default passwords are stored.'}
                    </p>
                  </div>
                </div>

                <form
                  onSubmit={handleInviteAccount}
                  className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
                >
                  <input
                    type="text"
                    required
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Display Name"
                    className="min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                  />
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="user@domain.com"
                    className="min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) =>
                      setInviteRole(e.target.value as Exclude<UserRole, 'admin'>)
                    }
                    className="min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                  >
                    <option value="franchise_owner">Franchise Owner</option>
                    <option value="auctioneer">Auctioneer</option>
                    <option value="scorer">Scorer</option>
                    <option value="public_viewer">Public Viewer</option>
                  </select>

                  {inviteRole === 'scorer' ? (
                    <select
                      value={inviteScorerTier}
                      onChange={(e) => setInviteScorerTier(e.target.value as ScorerTier)}
                      className="min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                    >
                      <option value="scorer">Standard Scorer</option>
                      <option value="chief_scorer">Chief Scorer</option>
                    </select>
                  ) : inviteRole === 'franchise_owner' ? (
                    <select
                      value={inviteFranchiseId || franchises[0]?.id || ''}
                      onChange={(e) => setInviteFranchiseId(e.target.value)}
                      className="min-h-[42px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-xs text-white"
                    >
                      <option value="">Assign Later</option>
                      {franchises.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.shortCode})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="flex items-center text-xs text-slate-400 px-2">
                      Assigned to active tournament
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="gold-metallic-btn min-h-[44px] rounded-xl px-4 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                  >
                    Create &amp; Send Invite
                  </button>
                </form>
              </GlassPanel>

              {/* Access Request Approvals */}
              <GlassPanel accent="obsidian" className="p-6">
                <h2 className="font-display text-lg font-semibold text-white">
                  Pending Access Requests ({pendingRequests.length})
                </h2>
                <div className="mt-4">
                  {pendingRequests.length === 0 ? (
                    <EmptyState
                      icon={<Shield className="h-5 w-5" />}
                      title="No Pending Access Requests"
                      description="Franchise owners, auctioneers, and scorers requesting account elevation appear here."
                    />
                  ) : (
                    <div className="space-y-3">
                      {pendingRequests.map((req) => (
                        <div
                          key={req.id}
                          className="flex flex-col gap-4 rounded-xl border border-white/10 bg-[#060D1A]/70 p-4 lg:flex-row lg:items-center lg:justify-between"
                        >
                          <div>
                            <p className="font-semibold text-white">
                              {req.displayName} · <span className="text-slate-300">{req.email}</span>
                            </p>
                            <p className="mt-1 text-xs text-[#F2CF66]">
                              Requested: {formatRoleLabel(req.requestedRole)}
                              {req.requestedScorerTier
                                ? ` (${formatRoleLabel(req.requestedScorerTier)})`
                                : ''}
                              {req.requestedFranchiseName
                                ? ` · Franchise: ${req.requestedFranchiseName}`
                                : ''}
                            </p>
                            {req.notes && (
                              <p className="mt-1 text-xs text-slate-400">Note: {req.notes}</p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {req.requestedRole === 'franchise_owner' && franchises.length > 0 && (
                              <select
                                value={
                                  approvalFranchiseMap[req.id] ??
                                  req.requestedFranchiseId ??
                                  franchises[0]?.id ??
                                  ''
                                }
                                onChange={(e) =>
                                  setApprovalFranchiseMap((prev) => ({
                                    ...prev,
                                    [req.id]: e.target.value,
                                  }))
                                }
                                className="min-h-[38px] rounded-lg border border-white/15 bg-[#0B162C] px-3 text-xs text-white"
                              >
                                {franchises.map((f) => (
                                  <option key={f.id} value={f.id}>
                                    Link: {f.name} ({f.shortCode})
                                  </option>
                                ))}
                              </select>
                            )}

                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (!profile) return;
                                void runAdminAction(
                                  () =>
                                    reviewAccessRequest(req, 'approved', profile, {
                                      assignFranchiseId:
                                        approvalFranchiseMap[req.id] ??
                                        req.requestedFranchiseId ??
                                        franchises[0]?.id ??
                                        null,
                                      tournamentId: activeTournament?.id ?? null,
                                      assignScorerTier: req.requestedScorerTier ?? 'scorer',
                                    }),
                                  `Approved ${req.displayName}.`
                                );
                              }}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/40 px-3.5 text-xs font-semibold text-emerald-200"
                            >
                              <Check className="h-3.5 w-3.5" /> {t.approve}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (!profile) return;
                                void runAdminAction(
                                  () => reviewAccessRequest(req, 'rejected', profile),
                                  `Rejected ${req.displayName}.`
                                );
                              }}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-rose-500/15 border border-rose-400/35 px-3.5 text-xs font-semibold text-rose-200"
                            >
                              <X className="h-3.5 w-3.5" /> {t.reject}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </GlassPanel>

              {/* User Role, Official Assignment, Reset & Suspension Table */}
              <GlassPanel accent="obsidian" className="p-6">
                <h2 className="font-display text-lg font-semibold text-white">
                  User Permissions, Officials &amp; Account Status
                </h2>
                <div className="mt-4 overflow-x-auto">
                  {users.length === 0 ? (
                    <p className="text-sm text-slate-400">No user profiles synced yet.</p>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-white/10 text-slate-400">
                        <tr>
                          <th className="py-2.5 pr-3">User</th>
                          <th className="py-2.5 pr-3">Role</th>
                          <th className="py-2.5 pr-3">Tier / Assignment</th>
                          <th className="py-2.5 pr-3">Status</th>
                          <th className="py-2.5 text-right">Reset Password</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {users.map((u) => {
                          const assignedActiveTourney = activeTournament
                            ? Boolean(u.assignedTournamentIds?.[activeTournament.id])
                            : false;
                          return (
                            <tr key={u.uid}>
                              <td className="py-3 pr-3">
                                <p className="font-medium text-white">{u.displayName}</p>
                                <p className="text-slate-400">{u.email}</p>
                              </td>
                              <td className="py-3 pr-3">
                                <select
                                  value={u.role}
                                  disabled={busy || u.uid === profile?.uid}
                                  onChange={(e) => {
                                    if (!profile) return;
                                    const nextRole = e.target.value as UserProfile['role'];
                                    void runAdminAction(
                                      () => updateUserRoleAndTier(u.uid, { role: nextRole }, profile),
                                      `Updated ${u.displayName} role.`
                                    );
                                  }}
                                  className="min-h-[36px] rounded-lg border border-white/15 bg-[#060D1A] px-2 text-xs text-white disabled:opacity-60"
                                >
                                  <option value="public_viewer">Public Viewer</option>
                                  <option value="franchise_owner">Franchise Owner</option>
                                  <option value="auctioneer">Auctioneer</option>
                                  <option value="scorer">Scorer</option>
                                  <option value="admin">Admin</option>
                                </select>
                              </td>
                              <td className="py-3 pr-3 space-x-2">
                                {u.role === 'scorer' && (
                                  <select
                                    value={u.scorerTier ?? 'scorer'}
                                    disabled={busy}
                                    onChange={(e) => {
                                      if (!profile) return;
                                      void runAdminAction(
                                        () =>
                                          updateUserRoleAndTier(
                                            u.uid,
                                            { scorerTier: e.target.value as ScorerTier },
                                            profile
                                          ),
                                        `Updated ${u.displayName} scorer tier.`
                                      );
                                    }}
                                    className="min-h-[34px] rounded-lg border border-white/15 bg-[#060D1A] px-2 text-xs text-[#F2CF66]"
                                  >
                                    <option value="scorer">Scorer</option>
                                    <option value="chief_scorer">Chief Scorer</option>
                                  </select>
                                )}
                                {(u.role === 'scorer' || u.role === 'auctioneer') &&
                                  activeTournament && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        profile &&
                                        void runAdminAction(
                                          () =>
                                            assignOfficialToTournament(
                                              u,
                                              activeTournament.id,
                                              !assignedActiveTourney,
                                              profile
                                            ),
                                          `${assignedActiveTourney ? 'Removed' : 'Assigned'} ${u.displayName} for ${activeTournament.shortName}.`
                                        )
                                      }
                                      className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-medium ${
                                        assignedActiveTourney
                                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                                          : 'border-white/15 bg-white/5 text-slate-300'
                                      }`}
                                    >
                                      {assignedActiveTourney
                                        ? `Assigned: ${activeTournament.shortName}`
                                        : `Assign to ${activeTournament.shortName}`}
                                    </button>
                                  )}
                                {u.role === 'franchise_owner' && activeTournament && (
                                  <select
                                    value={u.franchiseId ?? ''}
                                    disabled={busy}
                                    onChange={(e) => {
                                      if (!profile) return;
                                      const fId = e.target.value;
                                      void runAdminAction(
                                        () =>
                                          assignUserToFranchise(
                                            u,
                                            activeTournament.id,
                                            fId,
                                            profile
                                          ),
                                        fId
                                          ? `Linked ${u.displayName} to franchise.`
                                          : `Unlinked ${u.displayName}.`
                                      );
                                    }}
                                    className="min-h-[34px] rounded-lg border border-white/15 bg-[#060D1A] px-2 text-xs text-white"
                                  >
                                    <option value="">Unassigned</option>
                                    {franchises.map((f) => (
                                      <option key={f.id} value={f.id}>
                                        {f.name} ({f.shortCode})
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </td>
                              <td className="py-3 pr-3">
                                <select
                                  value={u.status}
                                  disabled={busy || u.uid === profile?.uid}
                                  onChange={(e) => {
                                    if (!profile) return;
                                    const nextStatus = e.target.value as UserProfile['status'];
                                    void runAdminAction(
                                      () =>
                                        updateUserRoleAndTier(
                                          u.uid,
                                          { status: nextStatus },
                                          profile
                                        ),
                                      `Updated ${u.displayName} status to ${nextStatus}.`
                                    );
                                  }}
                                  className="min-h-[34px] rounded-lg border border-white/15 bg-[#060D1A] px-2 text-xs text-white disabled:opacity-60"
                                >
                                  <option value="active">Active</option>
                                  <option value="pending">Pending</option>
                                  <option value="suspended">Suspended</option>
                                </select>
                              </td>
                              <td className="py-3 text-right">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void runAdminAction(
                                      async () => {
                                        if (authMode === 'built_in_server') {
                                          const path = await generateAdminResetPath(u.email);
                                          if (path && typeof window !== 'undefined') {
                                            setOneTimeSetupUrl({
                                              email: u.email,
                                              url: `${window.location.origin}${path}`,
                                            });
                                            setCopiedSetupUrl(false);
                                          }
                                        } else {
                                          await sendPasswordReset(u.email);
                                        }
                                      },
                                      authMode === 'built_in_server'
                                        ? `One-time password setup link generated for ${u.email}.`
                                        : `Password reset link sent to ${u.email}.`
                                    )
                                  }
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-[11px] text-[#F2CF66] hover:bg-white/10"
                                >
                                  <KeyRound className="h-3 w-3" />{' '}
                                  {authMode === 'built_in_server' ? 'Reset Link' : 'Reset Email'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </GlassPanel>
            </div>
          )}

          {/* PLAYERS & EDITABLE PDF/CSV IMPORT */}
          {section === 'players' && (
            <div className="space-y-6">
              {!activeTournament ? (
                <EmptyState
                  title="Select or Create a Tournament"
                  description="Player registrations and imports belong to a tournament pool."
                />
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <GlassPanel accent="obsidian" className="lg:col-span-7 p-6">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="font-display text-lg font-semibold text-white">
                          Complete Player Registration (Public Card + Admin-Only Vault)
                        </h2>
                        {playerDraft.hasRestorableDraft && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <AutoSaveStatusBadge
                              state={playerDraft.syncState}
                              detail="Draft kept locally"
                            />
                            <button
                              type="button"
                              onClick={() => playerDraft.restoreSavedDraft()}
                              className="min-h-[30px] rounded-lg border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-2 text-[11px] font-semibold text-[#F3D37A]"
                            >
                              Restore
                            </button>
                            <button
                              type="button"
                              onClick={() => playerDraft.discardDraft()}
                              className="min-h-[30px] rounded-lg border border-white/15 bg-white/5 px-2 text-[11px] text-slate-300 hover:text-white"
                            >
                              Discard
                            </button>
                          </div>
                        )}
                      </div>
                      <form onSubmit={handleRegisterPlayer} className="mt-4 space-y-3 text-xs">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <label className="block text-slate-300">
                            Player Code (optional)
                            <input
                              type="text"
                              value={pCode}
                              onChange={(e) => setPCode(e.target.value)}
                              placeholder="Auto-generated if blank"
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white uppercase"
                            />
                          </label>
                          <label className="sm:col-span-2 block text-slate-300">
                            Full Name *
                            <input
                              type="text"
                              required
                              value={pName}
                              onChange={(e) => setPName(e.target.value)}
                              placeholder="Riyan Bora"
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                          </label>
                        </div>

                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                          <label className="block text-slate-300">
                            Category
                            <select
                              value={pRole}
                              onChange={(e) => setPRole(e.target.value as PlayerRole)}
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white"
                            >
                              <option value="batter">Batter</option>
                              <option value="bowler">Bowler</option>
                              <option value="all_rounder">All-Rounder</option>
                              <option value="wicket_keeper">Wicket-Keeper</option>
                            </select>
                          </label>
                          <label className="block text-slate-300">
                            Batting
                            <select
                              value={pBat}
                              onChange={(e) => setPBat(e.target.value as BattingStyle)}
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white"
                            >
                              <option value="right_hand">Right Hand</option>
                              <option value="left_hand">Left Hand</option>
                            </select>
                          </label>
                          <label className="block text-slate-300">
                            Bowling
                            <select
                              value={pBowl}
                              onChange={(e) => setPBowl(e.target.value as BowlingStyle)}
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white"
                            >
                              <option value="none">None</option>
                              <option value="right_arm_fast">Right Fast</option>
                              <option value="right_arm_medium">Right Medium</option>
                              <option value="right_arm_spin">Right Spin</option>
                              <option value="left_arm_fast">Left Fast</option>
                              <option value="left_arm_medium">Left Medium</option>
                              <option value="left_arm_spin">Left Spin</option>
                            </select>
                          </label>
                          <label className="block text-slate-300">
                            Base Price
                            <input
                              type="number"
                              required
                              min={0}
                              step={500}
                              value={pBasePrice}
                              onChange={(e) => setPBasePrice(Number(e.target.value))}
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white font-mono-tabular"
                            />
                          </label>
                        </div>

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-5 items-center">
                          <label className="block text-slate-300">
                            Nationality
                            <input
                              type="text"
                              required
                              value={pNation}
                              onChange={(e) => setPNation(e.target.value)}
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                          </label>
                          <label className="block text-slate-300">
                            Previous Team
                            <input
                              type="text"
                              value={pPrevTeam}
                              onChange={(e) => setPPrevTeam(e.target.value)}
                              placeholder="Optional"
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                          </label>
                          <label className="block text-slate-300">
                            Marquee Set
                            <input
                              type="text"
                              value={pSet}
                              onChange={(e) => setPSet(e.target.value)}
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                          </label>
                          <label className="block text-slate-300">
                            Approval Status
                            <select
                              value={pRegStatus}
                              onChange={(e) =>
                                setPRegStatus(e.target.value as 'approved' | 'pending')
                              }
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white"
                            >
                              <option value="approved">Approved</option>
                              <option value="pending">Pending Review</option>
                            </select>
                          </label>
                          <label className="block text-slate-300">
                            Assign to Squad
                            <select
                              value={pDirectFranchiseId}
                              onChange={(e) => setPDirectFranchiseId(e.target.value)}
                              className="mt-1 w-full min-h-[40px] rounded-xl border border-white/15 bg-[#060D1A] px-2 text-white"
                            >
                              <option value="">None (Pool/Auction)</option>
                              {franchises.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.name} ({f.shortCode})
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <label className="flex items-center gap-2 text-slate-200">
                            <input
                              type="checkbox"
                              checked={pOverseas}
                              onChange={(e) => setPOverseas(e.target.checked)}
                              className="h-4 w-4 accent-[#D4AF37]"
                            />
                            Counts Toward Overseas Player Cap
                          </label>

                          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs text-white hover:bg-white/10">
                            <Upload className="h-3.5 w-3.5 text-[#D4AF37]" />
                            {pPhotoDataUrl ? 'Photo Attached (Compressed)' : 'Optional Photo'}
                            <input
                              type="file"
                              accept="image/*"
                              onChange={handlePlayerPhotoUpload}
                              className="sr-only"
                            />
                          </label>
                        </div>

                        {/* Admin-Only Contact Vault */}
                        <div className="border-t border-white/10 pt-3">
                          <div className="flex items-center gap-2 text-xs font-semibold text-[#F2CF66]">
                            <Lock className="h-3.5 w-3.5" />
                            Admin-Only Private Contact &amp; Identity Vault (/playerContacts)
                          </div>
                          <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                            <input
                              type="number"
                              min={10}
                              max={70}
                              value={pAge}
                              onChange={(e) => setPAge(e.target.value)}
                              placeholder="Age"
                              className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white font-mono-tabular"
                            />
                            <input
                              type="date"
                              value={pDob}
                              onChange={(e) => setPDob(e.target.value)}
                              className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-2.5 text-white"
                            />
                            <input
                              type="text"
                              value={pVillage}
                              onChange={(e) => setPVillage(e.target.value)}
                              placeholder="Village / Town"
                              className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                            <input
                              type="tel"
                              value={pPhone}
                              onChange={(e) => setPPhone(e.target.value)}
                              placeholder="Phone"
                              className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                            <input
                              type="email"
                              value={pEmail}
                              onChange={(e) => setPEmail(e.target.value)}
                              placeholder="Email"
                              className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                            <input
                              type="text"
                              value={pEmergencyName}
                              onChange={(e) => setPEmergencyName(e.target.value)}
                              placeholder="Emergency Contact"
                              className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                            <input
                              type="tel"
                              value={pEmergencyPhone}
                              onChange={(e) => setPEmergencyPhone(e.target.value)}
                              placeholder="Emergency Phone"
                              className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                            <input
                              type="text"
                              value={pAddress}
                              onChange={(e) => setPAddress(e.target.value)}
                              placeholder="Residential Address"
                              className="min-h-[38px] rounded-xl border border-white/15 bg-[#060D1A] px-3 text-white"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={busy}
                          className="gold-metallic-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 text-sm font-semibold whitespace-nowrap disabled:opacity-50"
                        >
                          <Plus className="h-4 w-4" /> Save Player Profile
                        </button>
                      </form>
                    </GlassPanel>

                    {/* Client-Side PDF / CSV Import with Inline Preview Editor */}
                    <GlassPanel accent="gold" className="lg:col-span-5 p-6 space-y-3">
                      <div className="flex items-center gap-2">
                        <FileText className="h-5 w-5 text-[#D4AF37]" />
                        <h2 className="font-display text-lg font-semibold text-white">
                          PDF / CSV Roster Import
                        </h2>
                      </div>
                      <p className="text-xs leading-relaxed text-slate-300">
                        Extracts embedded text lines locally in browser (zero cost). Expected columns:{' '}
                        <code className="text-[#F2CF66]">
                          Name | Role | Nationality | BasePrice | Set
                        </code>
                        . Local OCR for scanned image PDFs is not included on the zero-cost plan.
                      </p>

                      <label className="flex min-h-[92px] cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-[#D4AF37]/40 bg-[#060D1A]/60 p-4 text-center hover:bg-[#060D1A]">
                        <Upload className="h-5 w-5 text-[#D4AF37]" />
                        <span className="mt-1.5 text-xs font-semibold text-white">
                          {pdfParsing
                            ? 'Extracting text...'
                            : pdfFileName || 'Choose PDF, CSV, or TXT Roster'}
                        </span>
                        <input
                          type="file"
                          accept="application/pdf,.csv,.txt,text/csv,text/plain"
                          onChange={handlePdfOrCsvUpload}
                          className="sr-only"
                        />
                      </label>

                      {pdfWarning && (
                        <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200 flex items-start gap-2">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400 mt-0.5" />
                          <span>{pdfWarning}</span>
                        </div>
                      )}

                      {pdfPreview.length > 0 && (
                        <div className="space-y-3">
                          <div className="max-h-72 overflow-y-auto rounded-xl border border-white/10 bg-[#060D1A] p-2.5 text-xs space-y-2">
                            {pdfPreview.map((row, idx) => (
                              <div
                                key={row.tempId}
                                className="rounded-lg border border-white/10 bg-white/[0.02] p-2 space-y-1.5"
                              >
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={row.publicData.fullName}
                                    onChange={(e) => {
                                      const next = {
                                        ...row,
                                        publicData: { ...row.publicData, fullName: e.target.value },
                                      };
                                      setPdfPreview(revalidatePreviewRow(pdfPreview, idx, next));
                                    }}
                                    className="flex-1 min-h-[30px] rounded border border-white/15 bg-[#0B162C] px-2 text-xs text-white"
                                  />
                                  <select
                                    value={row.publicData.role}
                                    onChange={(e) => {
                                      const next = {
                                        ...row,
                                        publicData: {
                                          ...row.publicData,
                                          role: e.target.value as PlayerRole,
                                        },
                                      };
                                      setPdfPreview(revalidatePreviewRow(pdfPreview, idx, next));
                                    }}
                                    className="min-h-[30px] rounded border border-white/15 bg-[#0B162C] px-1.5 text-[11px] text-white"
                                  >
                                    <option value="batter">Batter</option>
                                    <option value="bowler">Bowler</option>
                                    <option value="all_rounder">All-Rounder</option>
                                    <option value="wicket_keeper">WK</option>
                                  </select>
                                  <input
                                    type="number"
                                    value={row.publicData.basePrice}
                                    onChange={(e) => {
                                      const next = {
                                        ...row,
                                        publicData: {
                                          ...row.publicData,
                                          basePrice: Number(e.target.value),
                                        },
                                      };
                                      setPdfPreview(revalidatePreviewRow(pdfPreview, idx, next));
                                    }}
                                    className="w-20 min-h-[30px] rounded border border-white/15 bg-[#0B162C] px-1.5 text-xs text-[#F2CF66] font-mono-tabular"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPdfPreview(pdfPreview.filter((_, i) => i !== idx))
                                    }
                                    className="p-1 text-slate-400 hover:text-rose-300"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                {row.warnings.length > 0 && (
                                  <p
                                    className={`text-[11px] ${
                                      row.isDuplicate ? 'text-rose-300' : 'text-amber-200'
                                    }`}
                                  >
                                    {row.isDuplicate ? 'DUPLICATE · ' : 'Warning: '}
                                    {row.warnings.join(' · ')}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={handleConfirmImport}
                            disabled={busy}
                            className="gold-metallic-btn w-full min-h-[44px] rounded-xl text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                          >
                            Confirm &amp; Import {pdfPreview.length} Players
                          </button>
                        </div>
                      )}
                    </GlassPanel>
                  </div>

                  {/* Registered Players Table */}
                  <GlassPanel accent="obsidian" className="p-6">
                    <h2 className="font-display text-lg font-semibold text-white">
                      Tournament Player Pool ({players.length})
                    </h2>
                    <div className="mt-4">
                      {players.length === 0 ? (
                        <EmptyState
                          title="No Players Registered Yet"
                          description="Add players individually or import a PDF/CSV roster above."
                        />
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-white/10 text-slate-400">
                              <tr>
                                <th className="py-2.5 pr-3">Code / Player</th>
                                <th className="py-2.5 pr-3">Category</th>
                                <th className="py-2.5 pr-3">Reg Status</th>
                                <th className="py-2.5 pr-3 text-right">Base Price</th>
                                <th className="py-2.5 pr-3">Private Contact</th>
                                <th className="py-2.5 text-right">Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/[0.06]">
                              {players.map((p) => {
                                const contact = playerContacts[p.id];
                                const isOpen = inspectedPlayerId === p.id;
                                return (
                                  <React.Fragment key={p.id}>
                                    <tr>
                                      <td className="py-3 pr-3 font-medium text-white">
                                        <div className="flex items-center gap-2.5">
                                          {p.photoDataUrl && (
                                            <img
                                              src={p.photoDataUrl}
                                              alt={p.fullName}
                                              className="h-8 w-8 rounded-lg object-cover border border-white/15"
                                            />
                                          )}
                                          <div>
                                            <p>{p.fullName}</p>
                                            <p className="text-[11px] text-slate-400 font-mono-tabular">
                                              {p.playerCode ?? p.id.slice(-6)} · {p.nationality}
                                            </p>
                                          </div>
                                        </div>
                                      </td>
                                      <td className="py-3 pr-3 text-slate-300">
                                        {formatRoleLabel(p.role)}
                                      </td>
                                      <td className="py-3 pr-3">
                                        <div className="flex items-center gap-2">
                                          <span className="capitalize text-[#F2CF66]">
                                            {p.registrationStatus ?? 'approved'}
                                          </span>
                                          {p.registrationStatus === 'pending' && profile && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                void runAdminAction(
                                                  () =>
                                                    approvePlayerRegistration(
                                                      activeTournament.id,
                                                      p.id,
                                                      p.fullName,
                                                      'approved',
                                                      profile
                                                    ),
                                                  `Approved ${p.fullName} for auction.`
                                                )
                                              }
                                              className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-200"
                                            >
                                              Approve
                                            </button>
                                          )}
                                        </div>
                                      </td>
                                      <td className="py-3 pr-3 text-right font-mono-tabular text-[#F2CF66]">
                                        {formatCurrency(p.basePrice, currency)}
                                      </td>
                                      <td className="py-3 pr-3">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setInspectedPlayerId(isOpen ? null : p.id)
                                          }
                                          className="text-[#F2CF66] hover:underline"
                                        >
                                          {isOpen ? 'Hide Vault' : 'View Admin Vault'}
                                        </button>
                                      </td>
                                      <td className="py-3 text-right">
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => {
                                            if (!profile) return;
                                            void runAdminAction(
                                              () =>
                                                deletePlayer(
                                                  activeTournament.id,
                                                  p.id,
                                                  p.fullName,
                                                  profile
                                                ),
                                              `Removed player ${p.fullName}.`
                                            );
                                          }}
                                          className="text-slate-400 hover:text-rose-300"
                                        >
                                          Delete
                                        </button>
                                      </td>
                                    </tr>
                                    {isOpen && (
                                      <tr className="bg-[#060D1A]/80">
                                        <td colSpan={6} className="px-4 py-3 text-slate-300">
                                          {contact ? (
                                            <div className="flex flex-wrap gap-x-6 gap-y-1">
                                              <span>Age: {contact.age ?? '—'}</span>
                                              <span>DOB: {contact.dateOfBirth || '—'}</span>
                                              <span>Village: {contact.village || '—'}</span>
                                              <span>Phone: {contact.phone || '—'}</span>
                                              <span>Email: {contact.email || '—'}</span>
                                              <span>
                                                Emergency: {contact.emergencyContactName || '—'} (
                                                {contact.emergencyContactPhone || '—'})
                                              </span>
                                              <span>Address: {contact.residentialAddress || '—'}</span>
                                            </div>
                                          ) : (
                                            <span>No private contact details recorded.</span>
                                          )}
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </GlassPanel>
                </>
              )}
            </div>
          )}

          {/* AUCTION, RETENTION & DRAFT */}
          {section === 'auction' && (
            !activeTournament || !profile ? (
              <EmptyState
                icon={<Gavel className="h-5 w-5" />}
                title="Select or Create a Tournament"
                description="Auction & draft controls require an active tournament."
              />
            ) : (
              <AdminAuctionDraftPanel
                tournament={activeTournament}
                franchises={franchises}
                players={players}
                auction={auction}
                draftRounds={draftRounds}
                retentions={retentions}
                purchases={purchases}
                profile={profile}
                busy={busy}
                runAction={runAdminAction}
              />
            )
          )}

          {/* FIXTURES & MATCH GOVERNANCE */}
          {section === 'fixtures' && (
            !activeTournament || !profile ? (
              <EmptyState
                icon={<Calendar className="h-5 w-5" />}
                title="Select or Create a Tournament"
                description="Fixture generation and scorer assignments require an active tournament."
              />
            ) : (
              <AdminMatchFixturesPanel
                tournament={activeTournament}
                franchises={franchises}
                matches={matches}
                players={players}
                squadsByFranchise={squadsByFranchise}
                users={users}
                inningsByMatch={inningsByMatch}
                ballsByMatch={ballsByMatch}
                profile={profile}
                busy={busy}
                runAction={runAdminAction}
              />
            )
          )}

          {/* REPORTS, BACKUP & AUDIT */}
          {section === 'reports' && (
            !activeTournament || !profile ? (
              <EmptyState
                title="Select or Create a Tournament"
                description="Exports, backups, and standings reports require an active tournament."
              />
            ) : (
              <AdminReportsBackupPanel
                tournament={activeTournament}
                franchises={franchises}
                players={players}
                matches={matches}
                purchases={purchases}
                pointsRows={pointsRows}
                playerStats={playerStats}
                backupMeta={backupMeta}
                auditLogs={auditLogs}
                profile={profile}
                busy={busy}
                runAction={runAdminAction}
              />
            )
          )}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
};
