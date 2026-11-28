import type { Mode, Side } from '../shared/rules';

export type { Mode, Side };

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

export interface PlayerView {
  userId: string;
  nickname: string;
  elo: number;
  isCaptain: boolean;
  isHost: boolean;
  isMe: boolean;
  accepted: boolean;
}

export interface ChatView {
  id: string;
  nickname: string;
  text: string;
  at: number;
  system: boolean;
  channel: 'all' | Side;
}

export interface MatchView {
  id: string;
  mode: Mode;
  phase: MatchPhase;
  serverNow: number;
  phaseEndsAt: number | null;
  map: string | null;
  maps: string[];
  bans: { map: string; side: Side; auto: boolean }[];
  sides: { ct: PlayerView[]; t: PlayerView[] };
  hostNickname: string | null;
  hostUserId: string;
  acceptedCount: number;
  totalPlayers: number;
  roomCode: string | null;
  format: { name: string; target: number; rounds: number };
  submissions: { side: Side; nickname: string; ctScore: number; tScore: number; uploadId: string | null }[];
  opponentSubmission: {
    side: Side;
    nickname: string;
    ctScore: number;
    tScore: number;
    uploadId: string | null;
  } | null;
  outcome: { winner: Side; ctScore: number; tScore: number; eloDelta: number | null; floorProtection: boolean } | null;
  chat: ChatView[];
  cancelReason: string | null;
  adminNote: string | null;
  me: {
    side: Side | null;
    isCaptain: boolean;
    isHost: boolean;
    accepted: boolean;
    submitted: boolean;
    turnSide: Side | null;
    canAccept: boolean;
    canBan: boolean;
    canPublishRoom: boolean;
    canSubmitResult: boolean;
    canConfirmOpponent: boolean;
    canLeave: boolean;
  } | null;
}

export interface QueueView {
  mode: Mode;
  joinedAt: number;
  endsAt: number;
  elapsedSec: number;
  range: number;
  partySize: number;
  playersInQueue: number;
}

export interface MeView {
  id: string;
  nickname: string;
  username: string | null;
  telegramId: string | null;
  cfProfileId: string | null;
  role: 'PLAYER' | 'MODERATOR' | 'ADMIN' | 'OWNER';
  status: 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED' | 'BANNED';
  elo5: number;
  elo1: number;
  bestElo5: number;
  bestElo1: number;
  level5: string;
  level1: string;
  stats: Record<Mode, { played: number; wins: number; losses: number }>;
  karma: KarmaSummaryView;
  cooldownUntil: number;
  inQueue: Mode | null;
  matchId: string | null;
  friends: number;
}

export interface Snapshot {
  serverNow: number;
  me: MeView;
  queue: QueueView | null;
  match: MatchView | null;
}

export interface HistoryItem {
  matchId: string;
  mode: Mode;
  map: string | null;
  playedAt: number;
  ourScore: number;
  theirScore: number;
  won: boolean;
  eloBefore: number;
  eloAfter: number;
  delta: number;
  floorProtection: boolean;
}

export interface DirectoryPlayer {
  id: string;
  nickname: string;
  elo5: number;
  elo1: number;
  online: boolean;
  isBot: boolean;
}

export interface BotButtonView {
  text: string;
  action: string;
}

export interface BotMessageView {
  id: string;
  userId: string;
  telegramId: string | null;
  kind: string;
  text: string;
  buttons: BotButtonView[][];
  createdAt: number;
  pressed: boolean;
}

export interface AppConfigView {
  devMode: boolean;
  botUsername: string | null;
  driver: string;
  deepLinkTemplate: string | null;
}

export type Relationship = 'SELF' | 'FRIEND' | 'INCOMING' | 'OUTGOING' | 'NONE';

export interface FriendView {
  id: string;
  nickname: string;
  elo5: number;
  elo1: number;
  online: boolean;
  karma: number;
  karmaCategory: string;
}

export interface FriendRequestView {
  id: string;
  fromUserId: string;
  toUserId: string;
  status: string;
  createdAt: number;
  nickname: string;
}

export interface FriendsResponse {
  friends: FriendView[];
  requests: { incoming: FriendRequestView[]; outgoing: FriendRequestView[] };
}

export interface DirectorySearchResult {
  id: string;
  nickname: string;
  elo5: number;
  elo1: number;
  karma: number;
  karmaCategory: string;
  relationship: Relationship;
  online: boolean;
}

export interface ConversationView {
  friendId: string;
  nickname: string;
  online: boolean;
  lastMessage: string;
  lastAt: number;
  unread: number;
}

export interface DirectMessageView {
  id: string;
  fromUserId: string;
  toUserId: string;
  text: string;
  createdAt: number;
  readAt: number | null;
  mine: boolean;
}

export interface KarmaSummaryView {
  value: number;
  count: number;
  uniqueRaters: number;
  category: 'EXCELLENT' | 'GOOD' | 'NEUTRAL' | 'LOW' | 'NEW';
  low: boolean;
}

export type TournamentStatus =
  | 'DRAFT'
  | 'REGISTRATION OPEN'
  | 'REGISTRATION CLOSED'
  | 'IN PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED';

export interface TournamentView {
  id: string;
  title: string;
  mode: Mode;
  format: string;
  capacity: number;
  prizeAmount: number;
  prizeType: 'STARS' | 'CASH' | 'REWARD_ITEM' | 'NONE';
  prizeText: string;
  status: TournamentStatus;
  startsAt: number;
  createdBy: string;
  createdAt: number;
  finishedAt: number | null;
  registered: number;
}

export interface TournamentEntryView {
  id: string;
  tournamentId: string;
  userId: string;
  nickname: string;
  status: string;
  registeredAt: number;
  place: number | null;
}

export interface TournamentMatchView {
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

export interface StandingRowView {
  userId: string;
  nickname: string;
  place: number;
  played: number;
  wins: number;
  losses: number;
  points: number;
  roundsWon: number;
  roundsLost: number;
  roundDiff: number;
}

export interface TournamentDetailView {
  tournament: TournamentView;
  entries: TournamentEntryView[];
  matches: TournamentMatchView[];
  standings: StandingRowView[];
  prizes: [number, number, number];
  myEntry: TournamentEntryView | null;
}

export interface AdminStatsView {
  users: number;
  bots: number;
  online: number;
  inQueue: number;
  activeMatches: number;
  needingStaff: number;
  tournaments: number;
  openTournaments: number;
  uploads: number;
  activeSanctions: number;
  friends: number;
  messages: number;
}

export interface AdminUserView {
  id: string;
  nickname: string;
  telegramId: string | null;
  role: 'PLAYER' | 'MODERATOR' | 'ADMIN' | 'OWNER';
  isBot: boolean;
  elo5: number;
  elo1: number;
  karma: number;
  karmaCategory: string;
  status: string;
  online: boolean;
  createdAt: number;
  sanctions: { id: string; level: string; reason: string; status: string; expiresAt: number | null }[];
}

export interface AdminMatchView {
  id: string;
  mode: Mode;
  phase: string;
  createdAt: number;
  pickedMap: string | null;
  roomCode: string | null;
  adminNote: string | null;
  cancelReason: string | null;
  bans: { map: string; side: Side; auto: boolean }[];
  players: { userId: string; nickname: string; side: Side; elo: number }[];
  submissions: { nickname: string; ctScore: number; tScore: number; uploadId: string | null }[];
}

export interface AuditEntryView {
  id: string;
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  meta: Record<string, unknown>;
  createdAt: number;
}

export interface AdminUploadView {
  id: string;
  userId: string;
  matchId: string | null;
  kind: string;
  size: number;
  mime: string;
  sha256: string;
  phash: string;
  createdAt: number;
  deletedAt: number | null;
  url: string;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData: string;
        ready: () => void;
        expand: () => void;
      };
    };
  }
}
