import { GAME_FORMAT, getLevel, type Mode, type Side } from '../../shared/rules';
import type { Match, MatchPlayer, User, Role, AccountStatus, KarmaSummary } from './types';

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
  phase: Match['phase'];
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
  role: Role;
  status: AccountStatus;
  elo5: number;
  elo1: number;
  bestElo5: number;
  bestElo1: number;
  level5: string;
  level1: string;
  stats: Record<Mode, { played: number; wins: number; losses: number }>;
  karma: KarmaSummary;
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

export function captainOf(players: MatchPlayer[], side: Side): MatchPlayer | null {
  const list = players.filter((p) => p.side === side);
  if (!list.length) return null;
  return list.reduce((best, p) => (p.elo > best.elo ? p : best), list[0]);
}

export function turnSideOf(match: Match): Side {
  return match.bans.length % 2 === 0 ? 'ct' : 't';
}

export function captainOfTurn(match: Match): MatchPlayer | null {
  return captainOf(match.players, turnSideOf(match));
}

export function toMatchView(match: Match, userId: string | null, now: number): MatchView {
  const me = userId ? match.players.find((p) => p.userId === userId) ?? null : null;
  const ctCaptain = captainOf(match.players, 'ct');
  const tCaptain = captainOf(match.players, 't');
  const turnSide = match.phase === 'VETO' && !match.pickedMap ? turnSideOf(match) : null;
  const turnCaptain = turnSide ? captainOfTurn(match) : null;
  const opponentSubmission = me
    ? match.submissions.find((s) => s.side !== me.side) ?? null
    : null;
  const myOutcome = match.outcome && me ? match.outcome.elo.find((e) => e.userId === me.userId) ?? null : null;

  return {
    id: match.id,
    mode: match.mode,
    phase: match.phase,
    serverNow: now,
    phaseEndsAt: match.phaseEndsAt,
    map: match.pickedMap,
    maps: match.maps,
    bans: match.bans.map((b) => ({ map: b.map, side: b.side, auto: b.auto })),
    sides: {
      ct: match.players.filter((p) => p.side === 'ct').map((p) => toPlayerView(p, match, userId ?? null, ctCaptain)),
      t: match.players.filter((p) => p.side === 't').map((p) => toPlayerView(p, match, userId ?? null, tCaptain)),
    },
    hostNickname: match.players.find((p) => p.userId === match.hostUserId)?.nickname ?? null,
    hostUserId: match.hostUserId,
    acceptedCount: match.players.filter((p) => p.accepted).length,
    totalPlayers: match.players.length,
    roomCode: match.roomCode,
    format: GAME_FORMAT[match.mode],
    submissions: match.submissions.map((s) => ({
      side: s.side,
      nickname: match.players.find((p) => p.userId === s.userId)?.nickname ?? '?',
      ctScore: s.ctScore,
      tScore: s.tScore,
      uploadId: s.uploadId,
    })),
    opponentSubmission: opponentSubmission
      ? {
          side: opponentSubmission.side,
          nickname: match.players.find((p) => p.userId === opponentSubmission.userId)?.nickname ?? '?',
          ctScore: opponentSubmission.ctScore,
          tScore: opponentSubmission.tScore,
          uploadId: opponentSubmission.uploadId,
        }
      : null,
    outcome: match.outcome
      ? {
          winner: match.outcome.winner,
          ctScore: match.outcome.ctScore,
          tScore: match.outcome.tScore,
          eloDelta: myOutcome ? myOutcome.delta : null,
          floorProtection: myOutcome ? myOutcome.floorProtection : false,
        }
      : null,
    chat: match.chat.slice(-60).map((c) => ({
      id: c.id,
      nickname: c.nickname,
      text: c.text,
      at: c.at,
      system: c.system,
      channel: c.channel,
    })),
    cancelReason: match.cancelReason,
    adminNote: match.adminNote,
    me: me
      ? {
          side: me.side,
          isCaptain: (me.side === 'ct' ? ctCaptain : tCaptain)?.userId === me.userId,
          isHost: match.hostUserId === me.userId,
          accepted: me.accepted,
          submitted: match.submissions.some((s) => s.userId === me.userId),
          turnSide,
          canAccept: match.phase === 'ACCEPTING' && !me.accepted,
          canBan:
            match.phase === 'VETO' &&
            !match.pickedMap &&
            turnCaptain?.userId === me.userId,
          canPublishRoom: match.phase === 'ROOM_SETUP' && match.hostUserId === me.userId,
          canSubmitResult:
            (match.phase === 'IN_PROGRESS' || match.phase === 'RESULT_PENDING') &&
            !match.submissions.some((s) => s.userId === me.userId) &&
            (match.mode === '1v1' || (me.side === 'ct' ? ctCaptain : tCaptain)?.userId === me.userId),
          canConfirmOpponent:
            (match.phase === 'IN_PROGRESS' || match.phase === 'RESULT_PENDING') &&
            !match.submissions.some((s) => s.userId === me.userId) &&
            match.submissions.some((s) => s.side !== me.side),
          canLeave: ['VETO', 'ROOM_SETUP', 'IN_PROGRESS', 'RESULT_PENDING'].includes(match.phase),
        }
      : null,
  };
}

function toPlayerView(p: MatchPlayer, match: Match, meId: string | null, captain: MatchPlayer | null): PlayerView {
  return {
    userId: p.userId,
    nickname: p.nickname,
    elo: p.elo,
    isCaptain: captain?.userId === p.userId,
    isHost: match.hostUserId === p.userId,
    isMe: meId === p.userId,
    accepted: p.accepted,
  };
}

export function toMeView(
  user: User,
  opts: { queueMode: Mode | null; matchId: string | null; status: AccountStatus; friends: number },
): MeView {
  return {
    id: user.id,
    nickname: user.nickname,
    username: user.username,
    telegramId: user.telegramId,
    cfProfileId: user.cfProfileId,
    role: user.role,
    status: opts.status,
    elo5: user.elo5,
    elo1: user.elo1,
    bestElo5: user.bestElo5,
    bestElo1: user.bestElo1,
    level5: getLevel(user.elo5).label,
    level1: getLevel(user.elo1).label,
    stats: user.stats,
    karma: user.karma,
    cooldownUntil: user.cooldownUntil,
    inQueue: opts.queueMode,
    matchId: opts.matchId,
    friends: opts.friends,
  };
}
