/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type UserRole =
  | 'admin'
  | 'franchise_owner'
  | 'auctioneer'
  | 'scorer'
  | 'public_viewer';

export type ScorerTier = 'scorer' | 'chief_scorer';

export type AccountStatus = 'active' | 'pending' | 'suspended';

export type SupportedLanguage = 'en' | 'hi' | 'as';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: AccountStatus;
  franchiseId?: string | null;
  scorerTier?: ScorerTier | null;
  assignedTournamentIds?: Record<string, boolean>;
  preferredLanguage?: SupportedLanguage;
  invitedBy?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AccessRequest {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  requestedRole: Exclude<UserRole, 'admin' | 'public_viewer'>;
  requestedTournamentId?: string | null;
  requestedFranchiseId?: string | null;
  requestedFranchiseName?: string | null;
  requestedScorerTier?: ScorerTier | null;
  notes?: string;
  status: AccessRequestStatus;
  reviewedBy?: string | null;
  reviewedAt?: number | null;
  createdAt: number;
}

export type TournamentFormat = 'T20' | 'T10' | 'ODI' | 'Test' | 'Custom';
export type TournamentScheduleFormat =
  | 'single_round_robin'
  | 'double_round_robin'
  | 'knockout'
  | 'league_playoffs'
  | 'custom';
export type TournamentStatus =
  | 'draft'
  | 'registration'
  | 'auction'
  | 'live'
  | 'completed'
  | 'archived';
export type AuctionMode = 'open_auction' | 'draft' | 'hybrid' | 'direct_squad';
export type TieBreakerCriterion = 'points' | 'wins' | 'net_run_rate' | 'head_to_head';

export interface RoleSquadQuotas {
  batter: number;
  bowler: number;
  all_rounder: number;
  wicket_keeper: number;
}

export interface ExtrasRulesConfig {
  wideRuns: number;
  noBallRuns: number;
  penaltyRunsDefault: number;
  reballWide: boolean;
  reballNoBall: boolean;
}

export interface TournamentConfig {
  franchiseCount: number;
  oversPerInnings: number;
  powerplayOvers: number;
  maxOversPerBowler: number;
  playingXI: number;
  franchisePurseCap: number;
  minSquadSize: number;
  maxSquadSize: number;
  maxOverseasPlayers: number;
  baseBidIncrement: number;
  bidCountdownSeconds: number;
  auctionMode: AuctionMode;
  allowPlayerRetention: boolean;
  maxRetentionsPerFranchise: number;
  retentionCostMultiplier: number;
  allowUnsoldReentry: boolean;
  maxAuctionRounds: number;
  roleQuotas: RoleSquadQuotas;
  scheduleFormat: TournamentScheduleFormat;
  playoffQualifiers: number;
  allowImpactPlayer: boolean;
  allowSuperOver: boolean;
  maxSuperOvers: number;
  extrasConfig: ExtrasRulesConfig;
  nrrAllOutRule: boolean;
  tieBreakers: TieBreakerCriterion[];
  pointsWin: number;
  pointsLoss: number;
  pointsTie: number;
  pointsNoResult: number;
  currencyCode: string;
  testConfig?: TestMatchConfig | null;
}

export interface Season {
  id: string;
  name: string;
  year: number;
  startDate: string;
  endDate: string;
  isActive: boolean;
  createdAt: number;
}

export interface Tournament {
  id: string;
  seasonId: string;
  name: string;
  shortName: string;
  format: TournamentFormat;
  venueCity: string;
  status: TournamentStatus;
  isPublished?: boolean;
  config: TournamentConfig;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * Public franchise profile stored at /franchises/{tournamentId}/{franchiseId}.
 * Private membership mappings are isolated at /franchiseMembers/{tournamentId}/{franchiseId}.
 */
export interface Franchise {
  id: string;
  tournamentId: string;
  name: string;
  shortCode: string;
  city: string;
  logoUrl?: string;
  primaryColor: string;
  secondaryColor: string;
  purseTotal: number;
  purseRemaining: number;
  maxSquadSize: number;
  retainedCount?: number;
  status: 'active' | 'pending' | 'inactive';
  createdAt: number;
  updatedAt: number;
  /** @deprecated Legacy field cleared on write; membership lives in /franchiseMembers */
  memberUids?: Record<string, boolean>;
}

export interface FranchiseMember {
  uid: string;
  email: string;
  displayName: string;
  assignedAt: number;
  assignedBy: string;
}

export interface TournamentOfficial {
  uid: string;
  email: string;
  displayName: string;
  role: 'auctioneer' | 'scorer';
  scorerTier?: ScorerTier | null;
  assignedAt: number;
  assignedBy: string;
}

export type PlayerRole = 'batter' | 'bowler' | 'all_rounder' | 'wicket_keeper';
export type BattingStyle = 'right_hand' | 'left_hand';
export type BowlingStyle =
  | 'right_arm_fast'
  | 'right_arm_medium'
  | 'right_arm_spin'
  | 'left_arm_fast'
  | 'left_arm_medium'
  | 'left_arm_spin'
  | 'none';

export type PlayerRegistrationStatus = 'pending' | 'approved' | 'rejected';
export type PlayerAuctionStatus =
  | 'registered'
  | 'on_block'
  | 'sold'
  | 'unsold'
  | 'withdrawn'
  | 'retained';

export interface PlayerCareerStats {
  matches: number;
  runs: number;
  ballsFaced?: number;
  notOuts?: number;
  fours?: number;
  sixes?: number;
  wickets: number;
  ballsBowled?: number;
  runsConceded?: number;
  catches?: number;
  stumpings?: number;
  runOuts?: number;
  strikeRate: number;
  economy: number;
  highestScore: string;
  bestBowling: string;
}

/**
 * Publicly readable player profile stored at /players/{tournamentId}/{playerId}.
 * Contains zero sensitive PII, contact details, village, or DOB.
 */
export interface Player {
  id: string;
  playerCode?: string;
  tournamentId: string;
  fullName: string;
  jerseyNumber?: number | null;
  photoDataUrl?: string | null;
  role: PlayerRole;
  battingStyle: BattingStyle;
  bowlingStyle: BowlingStyle;
  nationality: string;
  previousTeam?: string;
  isOverseas: boolean;
  marqueeSet: string;
  basePrice: number;
  registrationStatus?: PlayerRegistrationStatus;
  auctionStatus: PlayerAuctionStatus;
  auctionRound?: number;
  soldToFranchiseId?: string | null;
  soldPrice?: number | null;
  stats: PlayerCareerStats;
  importedFromPdf?: boolean;
  createdAt: number;
  updatedAt: number;
}

/**
 * Strictly Admin-only sensitive player contact record stored separately at
 * /playerContacts/{tournamentId}/{playerId} and enforced by database.rules.json.
 */
export interface PlayerPrivateContact {
  playerId: string;
  tournamentId: string;
  age?: number | null;
  dateOfBirth: string;
  village: string;
  residentialAddress: string;
  phone: string;
  email: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  idDocumentRef?: string;
  updatedAt: number;
}

export type AuctionStateStatus = 'idle' | 'live' | 'paused' | 'completed';

export interface AuctionSession {
  id: string;
  tournamentId: string;
  status: AuctionStateStatus;
  mode: AuctionMode;
  roundNumber: number;
  currentPlayerId?: string | null;
  currentBidAmount: number;
  highestBidderFranchiseId?: string | null;
  highestBidderUserUid?: string | null;
  countdownEndsAt?: number | null;
  countdownDurationSeconds?: number;
  lotNumber: number;
  lastActionSummary?: string;
  updatedBy: string;
  updatedAt: number;
}

export interface AuctionRound {
  id: string;
  tournamentId: string;
  roundNumber: number;
  label: string;
  status: 'pending' | 'active' | 'completed';
  includesUnsold: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface DraftSelection {
  pickIndex: number;
  franchiseId: string;
  playerId: string;
  price: number;
  pickedByUid: string;
  pickedAt: number;
}

export interface DraftOrderRound {
  roundNumber: number;
  tournamentId: string;
  status: 'pending' | 'active' | 'paused' | 'completed';
  franchiseOrder: string[];
  currentTurnIndex: number;
  selections: Record<string, DraftSelection>;
  seedNote: string;
  publishedAt: number;
  updatedAt: number;
}

export interface BidRecord {
  id: string;
  auctionId: string;
  tournamentId: string;
  playerId: string;
  franchiseId: string;
  bidderUid: string;
  amount: number;
  roundNumber?: number;
  timestamp: number;
}

export interface PurchaseRecord {
  id: string;
  tournamentId: string;
  playerId: string;
  playerName: string;
  franchiseId: string;
  price: number;
  acquisitionType: 'auction' | 'draft' | 'retained' | 'direct';
  roundNumber: number;
  status: 'active' | 'reverted';
  recordedByUid: string;
  timestamp: number;
}

export interface RetentionRecord {
  id: string;
  tournamentId: string;
  playerId: string;
  franchiseId: string;
  retainedPrice: number;
  retainedByUid: string;
  timestamp: number;
}

export interface SquadEntry {
  playerId: string;
  franchiseId: string;
  tournamentId: string;
  acquiredPrice: number;
  acquisitionType: 'auction' | 'draft' | 'retained' | 'direct';
  isCaptain?: boolean;
  isViceCaptain?: boolean;
  acquiredAt: number;
}

export type MatchType = 'tournament' | 'test' | 'friendly' | 'practice';

export type MatchScope = 'tournament' | 'standalone';

export type MatchStatus =
  | 'scheduled'
  | 'toss'
  | 'live'
  | 'paused'
  | 'innings_break'
  | 'super_over'
  | 'completed'
  | 'abandoned';

export type MatchStage =
  | 'league'
  | 'qualifier'
  | 'eliminator'
  | 'semi_final'
  | 'final'
  | 'custom';

export interface TestMatchConfig {
  durationDays: number;
  inningsPerTeam: 1 | 2;
  oversPerDay: number;
  followOnEnabled: boolean;
  followOnMarginRuns: number;
  allowDeclaration: boolean;
  newBallAfterOvers: number;
  drawOnTimeExpiry: boolean;
}

export interface TestMatchState {
  currentDay: number;
  followOnAvailable: boolean;
  followOnEnforced: boolean;
  followOnDeclined?: boolean;
  leadSummary?: string;
  outcomeType?: 'win_innings' | 'win_runs' | 'win_wickets' | 'draw' | 'tie' | null;
  daySessions?: Record<
    string,
    { day: number; startedAt: number; pausedAt?: number | null; note?: string }
  >;
}

export interface PracticeMatchConfig {
  includeInOverallStats: boolean;
  sessionNote?: string;
}

export interface IndependentTeamPlayer {
  id: string;
  sourcePlayerId?: string | null;
  sourceTournamentId?: string | null;
  fullName: string;
  role: PlayerRole;
  battingStyle: BattingStyle;
  bowlingStyle: BowlingStyle;
  jerseyNumber?: number | null;
}

export interface IndependentTeam {
  id: string;
  name: string;
  shortCode: string;
  city: string;
  primaryColor: string;
  secondaryColor: string;
  teamCategory: 'test' | 'friendly' | 'practice';
  players: Record<string, IndependentTeamPlayer>;
  createdByUid: string;
  createdAt: number;
  updatedAt: number;
}

export interface RainRevision {
  revisedOvers: number;
  revisedTarget: number;
  reason: string;
  updatedByUid: string;
  updatedAt: number;
}

export interface Match {
  id: string;
  tournamentId: string;
  matchType?: MatchType;
  isStandalone?: boolean;
  isPublished?: boolean;
  matchNumber: number;
  stage: MatchStage;
  roundLabel?: string;
  matchLabel?: string;
  formatName?: string;
  homeFranchiseId: string;
  awayFranchiseId: string;
  homeTeamName?: string;
  awayTeamName?: string;
  homeTeamShortCode?: string;
  awayTeamShortCode?: string;
  homeTeamSource?: 'franchise' | 'independent';
  awayTeamSource?: 'franchise' | 'independent';
  venue: string;
  scheduledDate?: string;
  scheduledTime?: string;
  scheduledAt: string;
  oversPerInnings?: number;
  powerplayOvers?: number;
  maxOversPerBowler?: number;
  playingTeamSize?: number;
  allowSubstitutions?: boolean;
  status: MatchStatus;
  homePlayingXI?: string[];
  awayPlayingXI?: string[];
  homeSubstitutes?: string[];
  awaySubstitutes?: string[];
  impactPlayerUsed?: {
    home?: string | null;
    away?: string | null;
  };
  tossWinnerFranchiseId?: string | null;
  tossDecision?: 'bat' | 'bowl' | null;
  rainRevision?: RainRevision | null;
  officials?: {
    umpire1?: string;
    umpire2?: string;
    matchReferee?: string;
    thirdUmpire?: string;
  };
  testConfig?: TestMatchConfig | null;
  testState?: TestMatchState | null;
  practiceConfig?: PracticeMatchConfig | null;
  createdByUid?: string;
  assignedScorerUids: Record<string, boolean>;
  chiefScorerUid?: string | null;
  isScorecardLocked?: boolean;
  lockedByUid?: string | null;
  lockedAt?: number | null;
  currentSuperOverNumber?: number;
  superOverTieResolvedByAdmin?: boolean;
  winnerFranchiseId?: string | null;
  resultSummary?: string | null;
  playerOfMatchId?: string | null;
  currentInningsNumber: 1 | 2 | 3 | 4;
  createdAt: number;
  updatedAt: number;
}

export interface InningsExtras {
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  penalty: number;
}

export interface Innings {
  id: string;
  matchId: string;
  tournamentId: string;
  inningsNumber: number;
  battingFranchiseId: string;
  bowlingFranchiseId: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  maxBalls: number;
  maxWickets?: number;
  isUnlimitedOvers?: boolean;
  declared?: boolean;
  declaredAtTimestamp?: number | null;
  followOnInnings?: boolean;
  dayNumber?: number;
  sessionNumber?: number;
  sessionName?: string;
  extras: InningsExtras;
  battingOrder?: string[];
  strikerId?: string | null;
  nonStrikerId?: string | null;
  currentBowlerId?: string | null;
  previousBowlerId?: string | null;
  isSuperOver: boolean;
  superOverNumber?: number;
  isCompleted: boolean;
  allOut?: boolean;
  targetRuns?: number | null;
  updatedAt: number;
}

export type DismissalType =
  | 'bowled'
  | 'caught'
  | 'lbw'
  | 'run_out'
  | 'stumped'
  | 'hit_wicket'
  | 'retired_out'
  | 'retired_hurt'
  | 'obstructing_field'
  | 'hit_ball_twice'
  | 'timed_out';

export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye' | 'penalty' | null;

export interface BallEvent {
  id: string;
  matchId: string;
  tournamentId: string;
  inningsId: string;
  isSuperOver?: boolean;
  superOverNumber?: number;
  sequenceNumber: number;
  overNumber: number;
  ballInOver: number;
  strikerPlayerId: string;
  nonStrikerPlayerId: string;
  bowlerPlayerId: string;
  runsBat: number;
  extraType: ExtraType;
  extraRuns: number;
  totalRuns: number;
  isLegalDelivery: boolean;
  isWicket: boolean;
  dismissalType?: DismissalType | null;
  dismissedPlayerId?: string | null;
  fielderPlayerId?: string | null;
  commentary?: string;
  clientOpId?: string;
  recordedByUid: string;
  timestamp: number;
}

export interface BatterScoreLine {
  playerId: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissalText: string;
  dismissalType?: DismissalType | null;
  bowlerPlayerId?: string | null;
  fielderPlayerId?: string | null;
}

export interface BowlerScoreLine {
  playerId: string;
  legalBalls: number;
  maidens: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

export interface PartnershipRecord {
  index: number;
  batter1Id: string;
  batter2Id: string;
  runs: number;
  balls: number;
  wicketNumber?: number;
}

export interface FallOfWicketRecord {
  wicketNumber: number;
  scoreRuns: number;
  oversDisplay: string;
  dismissedPlayerId: string;
  dismissalText: string;
}

export interface Scorecard {
  matchId: string;
  tournamentId: string;
  inningsId: string;
  inningsNumber: number;
  isSuperOver?: boolean;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: InningsExtras;
  batting: Record<string, BatterScoreLine>;
  bowling: Record<string, BowlerScoreLine>;
  partnerships?: PartnershipRecord[];
  fallOfWickets?: FallOfWicketRecord[];
  verifiedByChiefScorerUid?: string | null;
  verifiedAt?: number | null;
  updatedAt: number;
}

export interface SuperOverRecord {
  superOverNumber: number;
  matchId: string;
  tournamentId: string;
  status: 'active' | 'tied' | 'completed';
  firstBattingFranchiseId: string;
  secondBattingFranchiseId: string;
  innings1Runs: number;
  innings1Wickets: number;
  innings1LegalBalls: number;
  innings2Runs: number;
  innings2Wickets: number;
  innings2LegalBalls: number;
  winnerFranchiseId?: string | null;
  summary: string;
  updatedAt: number;
}

export interface PointsTableRow {
  franchiseId: string;
  tournamentId: string;
  played: number;
  won: number;
  lost: number;
  tied: number;
  draws?: number;
  noResult: number;
  points: number;
  runsScored: number;
  oversFacedDecimal: number;
  runsConceded: number;
  oversBowledDecimal: number;
  netRunRate: number;
  manualCorrectionNote?: string | null;
  correctedByUid?: string | null;
  updatedAt: number;
}

export interface PlayerTournamentStats {
  playerId: string;
  tournamentId: string;
  franchiseId?: string | null;
  matches: number;
  inningsBatted: number;
  runs: number;
  ballsFaced: number;
  notOuts: number;
  battingAverage: number;
  strikeRate: number;
  highestScoreRuns: number;
  highestScoreNotOut: boolean;
  highestScoreDisplay: string;
  fours: number;
  sixes: number;
  inningsBowled: number;
  wickets: number;
  ballsBowled: number;
  runsConceded: number;
  bowlingAverage: number;
  economyRate: number;
  bestBowlingWickets: number;
  bestBowlingRuns: number;
  bestBowlingDisplay: string;
  catches: number;
  stumpings: number;
  runOuts: number;
  playerOfMatchAwards: number;
  mvpPoints: number;
  superOver: {
    runs: number;
    ballsFaced: number;
    wickets: number;
    ballsBowled: number;
    runsConceded: number;
  };
  updatedAt: number;
}

export interface TournamentAnnouncement {
  id: string;
  tournamentId: string;
  title: string;
  message: string;
  priority: 'info' | 'important';
  createdByUid: string;
  createdAt: number;
}

export interface BackupMeta {
  tournamentId: string;
  lastExportAt?: number | null;
  lastExportByEmail?: string | null;
  lastRestoreAt?: number | null;
  lastRestoreByEmail?: string | null;
  schemaVersion: string;
}

export interface TournamentArchiveRecord {
  tournamentId: string;
  archivedAt: number;
  archivedByUid: string;
  snapshotSummary: {
    franchises: number;
    players: number;
    matches: number;
    winnerFranchiseId?: string | null;
  };
}

export interface OverallPlayerStats {
  playerId: string;
  fullName: string;
  role: PlayerRole;
  matches: number;
  tournamentMatches: number;
  practiceMatchesIncluded: number;
  runs: number;
  ballsFaced: number;
  notOuts: number;
  fours: number;
  sixes: number;
  wickets: number;
  ballsBowled: number;
  runsConceded: number;
  catches: number;
  stumpings: number;
  runOuts: number;
  strikeRate: number;
  economyRate: number;
  updatedAt: number;
}

export interface AuditLogEntry {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: UserRole;
  action: string;
  entityType:
    | 'tournament'
    | 'season'
    | 'franchise'
    | 'franchise_member'
    | 'independent_team'
    | 'standalone_match'
    | 'player'
    | 'player_contact'
    | 'user_role'
    | 'access_request'
    | 'auction'
    | 'draft'
    | 'retention'
    | 'match'
    | 'scoring'
    | 'super_over'
    | 'points_table'
    | 'announcement'
    | 'backup'
    | 'archive'
    | 'squad';
  entityId: string;
  previousValueSummary?: string;
  reason?: string;
  summary: string;
  timestamp: number;
}
