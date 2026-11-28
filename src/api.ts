import type {
  AdminMatchView,
  AdminStatsView,
  AdminUploadView,
  AdminUserView,
  AppConfigView,
  AuditEntryView,
  BotMessageView,
  ConversationView,
  DirectMessageView,
  DirectoryPlayer,
  DirectorySearchResult,
  FriendRequestView,
  FriendsResponse,
  HistoryItem,
  KarmaSummaryView,
  MeView,
  Mode,
  Snapshot,
  TournamentDetailView,
  TournamentEntryView,
  TournamentMatchView,
  TournamentView,
} from './types';
import type { Side } from '../shared/rules';

const TOKEN_KEY = 'clutch.token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
  const token = getToken();
  const res = await fetch(`/api/v1${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(auth && token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? 'Не удалось выполнить запрос.');
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, auth = true) => request<T>('GET', path, undefined, auth),
  post: <T>(path: string, body?: unknown, auth = true) => request<T>('POST', path, body, auth),
  del: <T>(path: string, auth = true) => request<T>('DELETE', path, undefined, auth),

  config: () => request<AppConfigView>('GET', '/config', undefined, false),
  telegramAuth: (initData: string) => request<{ token: string; me: MeView }>('POST', '/auth/telegram', { initData }, false),
  linkRequest: () =>
    request<{ loginId: string; code: string; expiresAt: number; deepLink: string | null }>(
      'POST',
      '/auth/link/request',
      {},
      false,
    ),
  linkPoll: (loginId: string) =>
    request<{ status: 'pending' } | { status: 'ok'; token: string; me: MeView }>(
      'POST',
      '/auth/link/poll',
      { loginId },
      false,
    ),
  devLogin: (nickname: string) => request<{ token: string; me: MeView }>('POST', '/auth/dev', { nickname }, false),
  state: () => request<Snapshot>('GET', '/state'),
  history: () => request<{ matches: HistoryItem[] }>('GET', '/matches/history'),
  players: () => request<{ players: DirectoryPlayer[] }>('GET', '/players'),
  search: (mode: Mode, party: string[]) => request<Snapshot>('POST', '/matchmaking/search', { mode, party }),
  cancelSearch: () => request<{ ok: true }>('DELETE', '/matchmaking/search'),
  accept: (id: string) => request<Snapshot>('POST', `/matches/${id}/accept`),
  decline: (id: string) => request<Snapshot>('POST', `/matches/${id}/decline`),
  ban: (id: string, map: string) => request<Snapshot>('POST', `/matches/${id}/ban`, { map }),
  publishRoom: (id: string, code: string) => request<Snapshot>('POST', `/matches/${id}/room`, { code }),
  submitResult: (id: string, won: boolean, ourScore: number, theirScore: number, uploadId: string | null) =>
    request<Snapshot>('POST', `/matches/${id}/result`, { won, ourScore, theirScore, uploadId }),
  confirmResult: (id: string) => request<Snapshot>('POST', `/matches/${id}/confirm`),
  dispute: (id: string) => request<Snapshot>('POST', `/matches/${id}/dispute`),
  leave: (id: string) => request<Snapshot>('POST', `/matches/${id}/leave`),
  chat: (id: string, text: string, channel: 'all' | Side) =>
    request<Snapshot>('POST', `/matches/${id}/chat`, { text, channel }),

  devOutbox: () => request<{ messages: BotMessageView[] }>('GET', '/dev/outbox?limit=40'),
  devPress: (messageId: string, index: number) => request<{ ok: true }>('POST', '/dev/bot/press', { messageId, index }),
  devBotText: (telegramId: string, text: string) => request<{ ok: true }>('POST', '/dev/bot/text', { telegramId, text }),
  devElo: (mode: Mode, value: number) => request<{ me: MeView }>('POST', '/dev/elo', { mode, value }),
  devRole: (role: string) => request<{ me: MeView }>('POST', '/dev/role', { role }),
  devDemoSearch: (mode: Mode, bots: number) => request<Snapshot>('POST', '/dev/demo/search', { mode, bots }),
  devReset: () => request<{ ok: true }>('POST', '/dev/reset'),

  // --- друзья
  friends: () => request<FriendsResponse>('GET', '/friends'),
  searchPlayers: (q: string) => request<{ players: DirectorySearchResult[] }>('GET', `/friends/search?q=${encodeURIComponent(q)}`),
  sendFriendRequest: (toUserId: string) => request<{ request: FriendRequestView }>('POST', '/friends/requests', { toUserId }),
  acceptFriend: (requestId: string) =>
    request<{ request: FriendRequestView }>('POST', `/friends/requests/${requestId}/accept`),
  declineFriend: (requestId: string) =>
    request<{ request: FriendRequestView }>('POST', `/friends/requests/${requestId}/decline`),
  removeFriend: (userId: string) => request<{ ok: true }>('DELETE', `/friends/${userId}`),

  // --- личные сообщения
  conversations: () => request<{ conversations: ConversationView[]; unread: number }>('GET', '/dm'),
  conversation: (userId: string) => request<{ messages: DirectMessageView[] }>('GET', `/dm/${userId}`),
  sendMessage: (userId: string, text: string) =>
    request<{ message: DirectMessageView }>('POST', `/dm/${userId}`, { text }),

  // --- карма
  karma: (userId: string) => request<{ karma: KarmaSummaryView }>('GET', `/karma/${userId}`),
  karmaPending: (matchId: string) =>
    request<{ pending: { id: string; nickname: string }[] }>('GET', `/karma/pending/${matchId}`),
  rateKarma: (matchId: string, targetId: string, value: number) =>
    request<{ applied: boolean; reason?: string; summary: KarmaSummaryView }>('POST', '/karma', {
      matchId,
      targetId,
      value,
    }),

  // --- скриншоты
  upload: async (file: File, kind: 'RESULT' | 'DISPUTE' | 'AVATAR', matchId?: string) => {
    const form = new FormData();
    form.append('kind', kind);
    if (matchId) form.append('matchId', matchId);
    form.append('file', file);
    const token = getToken();
    const res = await fetch('/api/v1/uploads', {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: form,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, data?.code ?? 'UPLOAD_FAILED', data?.message ?? 'Не удалось загрузить файл.');
    return data as { upload: { id: string; mime: string; size: number; sha256: string; phash: string; url: string } };
  },

  // --- турниры
  tournaments: (mode?: Mode) =>
    request<{ tournaments: TournamentView[] }>('GET', `/tournaments${mode ? `?mode=${mode}` : ''}`),
  tournament: (id: string) => request<TournamentDetailView>('GET', `/tournaments/${id}`),
  registerTournament: (id: string) => request<{ entry: TournamentEntryView }>('POST', `/tournaments/${id}/register`),
  unregisterTournament: (id: string) => request<{ ok: true }>('DELETE', `/tournaments/${id}/register`),

  // --- админ
  adminStats: () => request<AdminStatsView>('GET', '/admin/stats'),
  adminUsers: (q = '') => request<{ users: AdminUserView[] }>('GET', `/admin/users?q=${encodeURIComponent(q)}`),
  adminMatches: () => request<{ matches: AdminMatchView[] }>('GET', '/admin/matches'),
  adminAudit: () => request<{ entries: AuditEntryView[] }>('GET', '/admin/audit?limit=60'),
  adminUploads: () => request<{ uploads: AdminUploadView[] }>('GET', '/admin/uploads'),
  adminTournaments: () => request<{ tournaments: TournamentView[] }>('GET', '/admin/tournaments'),
  adminCreateTournament: (input: {
    title: string;
    mode: Mode;
    capacity: number;
    prizeAmount: number;
    prizeType: string;
    prizeText: string;
    startsAt: number;
    publish: boolean;
  }) => request<{ tournament: TournamentView }>('POST', '/admin/tournaments', input),
  adminCloseRegistration: (id: string, shrink = true) =>
    request<{ tournament: TournamentView }>('POST', `/admin/tournaments/${id}/close-registration`, { shrink }),
  adminPublishTournament: (id: string) =>
    request<{ tournament: TournamentView }>('POST', `/admin/tournaments/${id}/publish`, {}),
  adminCancelTournament: (id: string, reason: string) =>
    request<{ tournament: TournamentView }>('POST', `/admin/tournaments/${id}/cancel`, { reason }),
  adminFinishTournament: (id: string) =>
    request<{ tournament: TournamentView }>('POST', `/admin/tournaments/${id}/finish`, {}),
  adminReportTournamentResult: (tournamentId: string, matchId: string, scoreA: number, scoreB: number, noShow = false) =>
    request<{ match: TournamentMatchView }>('POST', `/admin/tournaments/${tournamentId}/matches/${matchId}/result`, {
      scoreA,
      scoreB,
      noShow,
    }),
  adminSetElo: (userId: string, mode: Mode, value: number, reason: string) =>
    request<{ me: MeView }>('POST', `/admin/users/${userId}/elo`, { mode, value, reason }),
  adminSanction: (userId: string, level: string, reason: string, hours: number) =>
    request<{ sanction: { id: string } }>('POST', `/admin/users/${userId}/sanction`, { level, reason, hours }),
  adminLiftSanction: (sanctionId: string, reason: string) =>
    request<{ sanction: { id: string } }>('POST', `/admin/sanctions/${sanctionId}/lift`, { reason }),
  adminSetRole: (userId: string, role: string) =>
    request<{ user: { id: string; role: string } }>('POST', `/admin/users/${userId}/role`, { role }),
  adminResolveMatch: (matchId: string, ctScore: number, tScore: number, reason: string) =>
    request<{ ok: true }>('POST', `/admin/matches/${matchId}/resolve`, { ctScore, tScore, reason }),
  adminCancelMatch: (matchId: string, reason: string) =>
    request<{ ok: true }>('POST', `/admin/matches/${matchId}/cancel`, { reason }),
};

export function subscribeSnapshots(onSnapshot: (snapshot: Snapshot) => void): () => void {
  const token = getToken();
  if (!token) return () => undefined;
  const source = new EventSource(`/api/v1/events?token=${encodeURIComponent(token)}`);
  source.addEventListener('snapshot', (event) => {
    try {
      onSnapshot(JSON.parse((event as MessageEvent).data) as Snapshot);
    } catch {
      /* ignore malformed frame */
    }
  });
  return () => source.close();
}
