import type { Mode, Side } from '../../shared/rules';

export type { Mode, Side };

export type Role = 'PLAYER' | 'MODERATOR' | 'ADMIN' | 'OWNER';

export type AccountStatus = 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED' | 'BANNED';

export interface ModeStats {
  played: number;
  wins: number;
  losses: number;
}

export interface KarmaSummary {
  value: number;
  count: number;
  uniqueRaters: number;
  category: 'EXCELLENT' | 'GOOD' | 'NEUTRAL' | 'LOW' | 'NEW';
  low: boolean;
}

export interface User {
  id: string;
  telegramId: string | null;
  nickname: string;
  username: string | null;
  cfProfileId: string | null;
  elo5: number;
  elo1: number;
  bestElo5: number;
  bestElo1: number;
  role: Role;
  createdAt: number;
  lastSeenAt: number;
  isBot: boolean;
  stats: Record<Mode, ModeStats>;
  cooldownUntil: number;
  acceptMisses: number[];
  /** Денормализованная карма: пересчитывается при каждой новой оценке. */
  karma: KarmaSummary;
}

export interface Session {
  id: string;
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

export interface LoginLink {
  id: string;
  code: string;
  status: 'pending' | 'approved';
  createdAt: number;
  expiresAt: number;
  userId: string | null;
}

export interface QueueEntry {
  id: string;
  mode: Mode;
  userIds: string[];
  joinedAt: number;
  priority: boolean;
}

export interface MatchPlayer {
  userId: string;
  nickname: string;
  elo: number;
  side: Side;
  accepted: boolean;
  acceptedAt: number | null;
}

export interface Ban {
  map: string;
  side: Side;
  userId: string;
  auto: boolean;
  at: number;
}

export interface ChatMessage {
  id: string;
  userId: string | null;
  nickname: string;
  text: string;
  at: number;
  system: boolean;
  channel: 'all' | Side;
}

export interface ResultSubmission {
  userId: string;
  side: Side;
  ctScore: number;
  tScore: number;
  at: number;
  uploadId: string | null;
}

export interface EloChange {
  userId: string;
  before: number;
  after: number;
  delta: number;
  floorProtection: boolean;
}

export type MatchPhase =
  | 'ACCEPTING'
  | 'VETO'
  | 'ROOM_SETUP'
  | 'IN_PROGRESS'
  | 'RESULT_PENDING'
  | 'DISPUTED'
  | 'AWAITING_ADMIN'
  | 'COMPLETED'
  | 'CANCELLED';

export const FINAL_PHASES: MatchPhase[] = ['COMPLETED', 'CANCELLED'];
export const ACTIVE_PHASES: MatchPhase[] = [
  'ACCEPTING',
  'VETO',
  'ROOM_SETUP',
  'IN_PROGRESS',
  'RESULT_PENDING',
  'DISPUTED',
  'AWAITING_ADMIN',
];

export interface Match {
  id: string;
  mode: Mode;
  phase: MatchPhase;
  createdAt: number;
  phaseStartedAt: number;
  phaseEndsAt: number | null;
  players: MatchPlayer[];
  maps: string[];
  bans: Ban[];
  pickedMap: string | null;
  hostUserId: string;
  hostAttempt: number;
  roomCode: string | null;
  roomCodeHistory: { code: string; at: number }[];
  submissions: ResultSubmission[];
  outcome: { winner: Side; ctScore: number; tScore: number; at: number; elo: EloChange[] } | null;
  chat: ChatMessage[];
  watchdogWarned: boolean;
  cancelReason: string | null;
  adminNote: string | null;
  parties: string[][];
  botPlan: { ctScore: number; tScore: number } | null;
}

export interface BotButton {
  text: string;
  action: string;
}

export interface BotMessage {
  id: string;
  userId: string;
  telegramId: string | null;
  kind: string;
  text: string;
  buttons: BotButton[][];
  createdAt: number;
  pressed: boolean;
}

export interface FriendRequest {
  id: string;
  fromUserId: string;
  toUserId: string;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED';
  createdAt: number;
  decidedAt: number | null;
}

export interface Friendship {
  id: string;
  aId: string;
  bId: string;
  createdAt: number;
}

export interface DirectMessage {
  id: string;
  fromUserId: string;
  toUserId: string;
  text: string;
  createdAt: number;
  readAt: number | null;
}

export interface KarmaRating {
  id: string;
  matchId: string;
  raterId: string;
  targetId: string;
  value: number;
  createdAt: number;
}

export type UploadKind = 'RESULT' | 'DISPUTE' | 'AVATAR';

export interface Upload {
  id: string;
  userId: string;
  matchId: string | null;
  kind: UploadKind;
  filename: string;
  storedName: string;
  mime: string;
  size: number;
  sha256: string;
  phash: string;
  createdAt: number;
  deletedAt: number | null;
}

export type TournamentStatus = 'DRAFT' | 'REGISTRATION OPEN' | 'REGISTRATION CLOSED' | 'IN PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type TournamentFormat = 'ROUND_ROBIN' | 'GROUPS_PLAYOFFS';

export interface Tournament {
  id: string;
  title: string;
  mode: Mode;
  format: TournamentFormat;
  capacity: 4 | 8 | 16 | 32;
  prizeAmount: number;
  prizeType: 'STARS' | 'CASH' | 'REWARD_ITEM' | 'NONE';
  prizeText: string;
  status: TournamentStatus;
  startsAt: number;
  createdBy: string;
  createdAt: number;
  finishedAt: number | null;
}

export interface TournamentEntry {
  id: string;
  tournamentId: string;
  userId: string;
  nickname: string;
  status: 'PENDING' | 'CONFIRMED';
  registeredAt: number;
  place: number | null;
}

export interface TournamentMatch {
  id: string;
  tournamentId: string;
  round: number;
  position: number;
  aUserId: string | null;
  bUserId: string | null;
  scoreA: number | null;
  scoreB: number | null;
  status: 'SCHEDULED' | 'IN PROGRESS' | 'COMPLETED' | 'NO_SHOW';
  reportedBy: string | null;
  reportedAt: number | null;
}

export type SanctionLevel = 'L1_WARNING' | 'L2_RANKED_BAN' | 'L3_SUSPENSION' | 'L4_BAN' | 'COOLDOWN';

export interface Sanction {
  id: string;
  userId: string;
  level: SanctionLevel;
  reason: string;
  issuedBy: string;
  startsAt: number;
  expiresAt: number | null;
  status: 'ACTIVE' | 'EXPIRED' | 'LIFTED';
  liftedBy: string | null;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  meta: Record<string, unknown>;
  createdAt: number;
}

export interface Db {
  version: number;
  users: User[];
  sessions: Session[];
  loginLinks: LoginLink[];
  queue: QueueEntry[];
  matches: Match[];
  outbox: BotMessage[];
  friendRequests: FriendRequest[];
  friendships: Friendship[];
  directMessages: DirectMessage[];
  karmaRatings: KarmaRating[];
  uploads: Upload[];
  tournaments: Tournament[];
  tournamentEntries: TournamentEntry[];
  tournamentMatches: TournamentMatch[];
  sanctions: Sanction[];
  auditLog: AuditLogEntry[];
}

export function emptyDb(): Db {
  return {
    version: 2,
    users: [],
    sessions: [],
    loginLinks: [],
    queue: [],
    matches: [],
    outbox: [],
    friendRequests: [],
    friendships: [],
    directMessages: [],
    karmaRatings: [],
    uploads: [],
    tournaments: [],
    tournamentEntries: [],
    tournamentMatches: [],
    sanctions: [],
    auditLog: [],
  };
}

export function newModeStats(): ModeStats {
  return { played: 0, wins: 0, losses: 0 };
}

export function newKarma(): KarmaSummary {
  return { value: 0, count: 0, uniqueRaters: 0, category: 'NEW', low: false };
}

/** ТЗ п. 10.1: категории считаются по округлённому до 0.1 значению. */
export function karmaCategory(value: number, count: number, uniqueRaters: number): KarmaSummary['category'] {
  if (!count || uniqueRaters < 1) return 'NEW';
  if (value >= 4.5) return 'EXCELLENT';
  if (value >= 3.6) return 'GOOD';
  if (value >= 3.1) return 'NEUTRAL';
  return 'LOW';
}
