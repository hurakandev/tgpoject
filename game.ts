import {
  ELO_FLOOR,
  GAME_FORMAT,
  MAP_POOL,
  START_ELO,
  applyElo,
  avg,
  searchRange,
  validateParty,
  validateScore,
  type Mode,
  type Side,
} from '../../shared/rules';
import type { Durations } from './config';
import { badRequest, conflict, forbidden, notFound } from './errors';
import { hashToken, newId, randomToken, twoDigitCode } from './infra';
import type { Persistence } from './store/persistence';
import { candidateOf, find1v1, find5v5, splitTeams } from './matchmaking';
import * as notify from './notify';
import type { OutgoingMessage } from './notify';
import type { AuditInput, ServiceCtx } from './services/ctx';
import { makeAudit } from './services/ctx';
import { KarmaService } from './services/karma';
import { accountStatus, rankedAllowed, socialAllowed } from './services/sanctions';
import { SocialService } from './services/social';
import { TournamentService } from './services/tournaments';
import { UploadService } from './services/uploads';
import {
  ACTIVE_PHASES,
  FINAL_PHASES,
  newKarma,
  newModeStats,
  type AccountStatus,
  type AuditLogEntry,
  type BotMessage,
  type Db,
  type LoginLink,
  type Match,
  type MatchPlayer,
  type QueueEntry,
  type Role,
  type Sanction,
  type SanctionLevel,
  type User,
} from './types';
import {
  captainOf,
  captainOfTurn,
  toMatchView,
  toMeView,
  turnSideOf,
  type HistoryItem,
  type Snapshot,
} from './views';

const ROOM_CODE_RE = /^CLUTCH-\d{4}$/;
const LEAVE_EARLY_COOLDOWN_MS = 6 * 60 * 60_000;
const LEAVE_MATCH_COOLDOWN_MS = 12 * 60 * 60_000;
const ONLINE_WINDOW_MS = 5 * 60_000;
const ACCEPT_MISS_WINDOW_MS = 24 * 60 * 60_000;

const BOT_NICKNAMES = [
  'ak1ra', 'frost', 'zeus_jr', 'm0nk', 'raven', 'b1t', 'kenzo', 'drift', 'oxy', 'skyline',
  'nova', 'tempo', 'flick', 'ghost', 'r4ge', 'echo', 'blaze', 'quartz', 'vega', 'sniper',
];

export interface TelegramProfile {
  id: string;
  username?: string;
  first_name?: string;
}

export interface GameOptions {
  store: Persistence<Db>;
  now: () => number;
  durations: Durations;
  uploadsDir: string;
  uploadSecret: string;
  log?: (message: string) => void;
  onChange?: () => void;
  onSend?: (message: BotMessage) => void;
}

export class Game {
  private readonly store: Persistence<Db>;
  private readonly now: () => number;
  private readonly durations: Durations;
  private onChange?: () => void;
  private onSend?: (message: BotMessage) => void;
  private botSeq = 0;

  readonly social: SocialService;
  readonly karma: KarmaService;
  readonly tournaments: TournamentService;
  readonly uploads: UploadService;

  private readonly ctx: ServiceCtx;

  constructor(opts: GameOptions) {
    this.store = opts.store;
    this.now = opts.now;
    this.durations = opts.durations;
    this.onChange = opts.onChange;
    this.onSend = opts.onSend;
    const self = this;
    this.ctx = {
      get db() {
        return self.db;
      },
      now: () => self.now(),
      changed: () => self.changed(),
      notify: (userId, kind, message) =>
        self.sendMessage(userId, kind, { text: message.text, buttons: message.buttons ?? [] }),
      audit: (input) => self.audit(input),
    };
    this.social = new SocialService(this.ctx);
    this.karma = new KarmaService(this.ctx);
    this.tournaments = new TournamentService(this.ctx);
    this.uploads = new UploadService(this.ctx, {
      dir: opts.uploadsDir,
      secret: opts.uploadSecret,
      log: opts.log,
    });
  }

  audit(input: AuditInput): AuditLogEntry {
    const entry = makeAudit(this.ctx, input, newId('audit'));
    this.db.auditLog.unshift(entry);
    if (this.db.auditLog.length > 5000) this.db.auditLog.length = 5000;
    this.store.touch();
    return entry;
  }

  setHandlers(handlers: { onChange?: () => void; onSend?: (m: BotMessage) => void }): void {
    this.onChange = handlers.onChange;
    this.onSend = handlers.onSend;
  }

  get db(): Db {
    return this.store.data;
  }

  private changed(): void {
    this.store.touch();
    this.onChange?.();
  }

  // ---------------------------------------------------------------- users

  userById(id: string): User | null {
    return this.db.users.find((u) => u.id === id) ?? null;
  }

  userByTelegram(telegramId: string): User | null {
    return this.db.users.find((u) => u.telegramId === telegramId) ?? null;
  }

  private requireUser(id: string): User {
    const user = this.userById(id);
    if (!user) throw notFound('USER_NOT_FOUND', 'Игрок не найден.');
    return user;
  }

  private uniqueNickname(): string {
    const taken = new Set(this.db.users.map((u) => u.nickname.toLowerCase()));
    for (;;) {
      const base = BOT_NICKNAMES[this.botSeq++ % BOT_NICKNAMES.length];
      const candidate = this.botSeq > BOT_NICKNAMES.length ? `${base}_${this.botSeq}` : base;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  createUser(data: {
    nickname: string;
    telegramId?: string | null;
    username?: string | null;
    isBot?: boolean;
    elo?: number;
    role?: Role;
  }): User {
    const now = this.now();
    const elo = Math.max(ELO_FLOOR, data.elo ?? START_ELO);
    const nickname = this.ensureNickname(data.nickname);
    const user: User = {
      id: newId('u'),
      telegramId: data.telegramId ?? null,
      nickname,
      username: data.username ?? null,
      cfProfileId: null,
      elo5: elo,
      elo1: elo,
      bestElo5: elo,
      bestElo1: elo,
      role: data.role ?? 'PLAYER',
      createdAt: now,
      lastSeenAt: now,
      isBot: data.isBot ?? false,
      stats: { '5v5': newModeStats(), '1v1': newModeStats() },
      cooldownUntil: 0,
      acceptMisses: [],
      karma: newKarma(),
    };
    this.db.users.push(user);
    this.changed();
    return user;
  }

  private ensureNickname(raw: string): string {
    const base = raw.trim().slice(0, 24) || 'player';
    const taken = new Set(this.db.users.map((u) => u.nickname.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    let i = 2;
    while (taken.has(`${base}${i}`.toLowerCase())) i++;
    return `${base}${i}`;
  }

  upsertTelegramUser(profile: TelegramProfile): User {
    const tg = String(profile.id);
    const existing = this.userByTelegram(tg);
    const now = this.now();
    if (existing) {
      existing.lastSeenAt = now;
      if (profile.username) existing.username = profile.username;
      this.changed();
      return existing;
    }
    return this.createUser({
      nickname: profile.username ?? profile.first_name ?? `tg${tg.slice(-4)}`,
      telegramId: tg,
      username: profile.username ?? null,
    });
  }

  setElo(userId: string, mode: Mode, value: number): User {
    const user = this.requireUser(userId);
    const next = Math.max(ELO_FLOOR, Math.round(value));
    if (mode === '5v5') {
      user.elo5 = next;
      user.bestElo5 = Math.max(user.bestElo5, next);
    } else {
      user.elo1 = next;
      user.bestElo1 = Math.max(user.bestElo1, next);
    }
    this.changed();
    return user;
  }

  directory(meId: string) {
    const now = this.now();
    return this.db.users
      .filter((u) => u.id !== meId && !this.activeMatchOf(u.id) && !this.queueEntryOf(u.id))
      .map((u) => ({
        id: u.id,
        nickname: u.nickname,
        elo5: u.elo5,
        elo1: u.elo1,
        online: now - u.lastSeenAt < ONLINE_WINDOW_MS,
        isBot: u.isBot,
      }))
      .sort((a, b) => a.nickname.localeCompare(b.nickname));
  }

  // ------------------------------------------------------------- sessions

  createSession(userId: string): string {
    this.requireUser(userId);
    const token = randomToken();
    const now = this.now();
    this.db.sessions.push({
      id: newId('s'),
      tokenHash: hashToken(token),
      userId,
      createdAt: now,
      expiresAt: now + this.durations.sessionMs,
    });
    // Максимум 3 активных устройства — самое старое отзывается (ТЗ п. 3.7).
    const mine = this.db.sessions.filter((s) => s.userId === userId).sort((a, b) => a.createdAt - b.createdAt);
    while (mine.length > 3) {
      const oldest = mine.shift()!;
      this.db.sessions = this.db.sessions.filter((s) => s.id !== oldest.id);
    }
    this.changed();
    return token;
  }

  resolveSession(token: string): User | null {
    const hash = hashToken(token);
    const session = this.db.sessions.find((s) => s.tokenHash === hash);
    if (!session) return null;
    if (session.expiresAt < this.now()) {
      this.db.sessions = this.db.sessions.filter((s) => s.id !== session.id);
      return null;
    }
    const user = this.userById(session.userId);
    if (user) user.lastSeenAt = this.now();
    return user;
  }

  revokeSession(token: string): void {
    const hash = hashToken(token);
    const before = this.db.sessions.length;
    this.db.sessions = this.db.sessions.filter((s) => s.tokenHash !== hash);
    if (this.db.sessions.length !== before) this.changed();
  }

  revokeAllSessions(userId: string): void {
    this.db.sessions = this.db.sessions.filter((s) => s.userId !== userId);
    this.changed();
  }

  // ---------------------------------------------------------- login links

  requestLoginLink(): LoginLink {
    const now = this.now();
    const link: LoginLink = {
      id: newId('login'),
      code: twoDigitCode(),
      status: 'pending',
      createdAt: now,
      expiresAt: now + this.durations.loginLinkMs,
      userId: null,
    };
    this.db.loginLinks.push(link);
    this.changed();
    return link;
  }

  loginLinkById(id: string): LoginLink | null {
    return this.db.loginLinks.find((l) => l.id === id) ?? null;
  }

  approveLoginLink(linkId: string, userId: string): LoginLink {
    const link = this.loginLinkById(linkId);
    if (!link) throw notFound('LOGIN_NOT_FOUND', 'Запрос входа не найден.');
    if (link.expiresAt < this.now()) throw conflict('LOGIN_EXPIRED', 'Ссылка входа истекла.');
    if (link.userId && link.userId !== userId) {
      throw forbidden('LOGIN_OWNER_MISMATCH', 'Ссылка входа привязана к другому аккаунту.');
    }
    link.userId = userId;
    link.status = 'approved';
    this.changed();
    return link;
  }

  denyLoginLink(linkId: string): void {
    this.db.loginLinks = this.db.loginLinks.filter((l) => l.id !== linkId);
    this.changed();
  }

  pollLoginLink(linkId: string): { status: 'pending' } | { status: 'ok'; token: string; userId: string } {
    const link = this.loginLinkById(linkId);
    if (!link) throw notFound('LOGIN_NOT_FOUND', 'Запрос входа не найден или устарел.');
    if (link.expiresAt < this.now()) {
      this.denyLoginLink(linkId);
      throw conflict('LOGIN_EXPIRED', 'Ссылка входа истекла.');
    }
    if (link.status === 'approved' && link.userId) {
      const token = this.createSession(link.userId);
      const userId = link.userId;
      this.denyLoginLink(linkId);
      return { status: 'ok', token, userId };
    }
    return { status: 'pending' };
  }

  handleBotText(telegramId: string, text: string): void {
    const t = text.trim();
    if (!t.startsWith('/start')) return;
    const payload = t.split(/\s+/)[1] ?? '';
    if (payload.startsWith('login_')) {
      const linkId = payload.slice('login_'.length);
      const link = this.loginLinkById(linkId);
      if (!link || link.expiresAt < this.now()) {
        const user = this.upsertTelegramUser({ id: telegramId });
        this.sendMessage(user.id, 'login', {
          text: 'Ссылка входа истекла. Запросите новую на сайте CLUTCH.GG.',
          buttons: [],
        });
        return;
      }
      const user = this.upsertTelegramUser({ id: telegramId });
      this.sendMessage(user.id, 'login', notify.loginPrompt(link.id, link.code, null));
      this.changed();
      return;
    }
    const user = this.upsertTelegramUser({ id: telegramId });
    this.sendMessage(user.id, 'hello', {
      text: `Привет, ${user.nickname}! Это бот CLUTCH.GG.\n5v5: ${user.elo5} ELO · 1v1: ${user.elo1} ELO`,
      buttons: [[{ text: '🏠 Открыть CLUTCH.GG', action: 'open' }]],
    });
    this.changed();
  }

  // ------------------------------------------------------------ messaging

  sendMessage(userId: string, kind: string, message: OutgoingMessage): BotMessage {
    const user = this.userById(userId);
    const msg: BotMessage = {
      id: newId('msg'),
      userId,
      telegramId: user?.telegramId ?? null,
      kind,
      text: message.text,
      buttons: message.buttons,
      createdAt: this.now(),
      pressed: false,
    };
    this.db.outbox.push(msg);
    if (this.db.outbox.length > 2000) this.db.outbox.splice(0, 1000);
    this.onSend?.(msg);
    return msg;
  }

  pressAction(userId: string, action: string): void {
    const [kind, ...rest] = action.split(':');
    switch (kind) {
      case 'accept':
        this.accept(rest[0], userId);
        return;
      case 'decline':
        this.decline(rest[0], userId);
        return;
      case 'ban':
        this.banMap(rest[0], userId, rest.slice(1).join(':'));
        return;
      case 'confirm':
        this.confirmOpponent(rest[0], userId);
        return;
      case 'friend': {
        const [decision, requestId] = rest;
        if (decision === 'accept') this.social.accept(userId, requestId);
        else this.social.decline(userId, requestId);
        return;
      }
      case 'dispute':
        this.dispute(rest[0], userId);
        return;
      case 'result': {
        const match = this.matchOrThrow(rest[0]);
        this.sendMessage(userId, 'score', notify.scoreGrid(match, rest[1] !== 'lose'));
        this.changed();
        return;
      }
      case 'score': {
        const [matchId, a, b] = rest;
        this.submitResult(matchId, userId, {
          won: Number(a) > Number(b),
          ourScore: Number(a),
          theirScore: Number(b),
        });
        return;
      }
      case 'login': {
        const [decision, linkId] = rest;
        if (decision === 'approve') {
          this.approveLoginLink(linkId, userId);
          this.sendMessage(userId, 'login', { text: '✅ Вход подтверждён. Вернитесь на сайт CLUTCH.GG.', buttons: [] });
        } else {
          this.denyLoginLink(linkId);
          this.sendMessage(userId, 'login', { text: '❌ Вход отменён.', buttons: [] });
        }
        this.changed();
        return;
      }
      default:
        return;
    }
  }

  pressMessageButton(messageId: string, index: number): void {
    const msg = this.db.outbox.find((m) => m.id === messageId);
    if (!msg) throw notFound('MESSAGE_NOT_FOUND', 'Сообщение не найдено.');
    const flat = msg.buttons.flat();
    const button = flat[index];
    if (!button) throw badRequest('BUTTON_NOT_FOUND', 'Кнопка не найдена.');
    msg.pressed = true;
    this.pressAction(msg.userId, button.action);
  }

  // ----------------------------------------------------------- matchmaking

  queueEntryOf(userId: string): QueueEntry | null {
    return this.db.queue.find((q) => q.userIds.includes(userId)) ?? null;
  }

  activeMatchOf(userId: string): Match | null {
    return (
      this.db.matches.find(
        (m) => ACTIVE_PHASES.includes(m.phase) && m.players.some((p) => p.userId === userId),
      ) ?? null
    );
  }

  currentMatch(userId: string): Match | null {
    const active = this.activeMatchOf(userId);
    if (active) return active;
    const now = this.now();
    const recent = this.db.matches
      .filter(
        (m) =>
          FINAL_PHASES.includes(m.phase) &&
          now - m.phaseStartedAt < 3 * 60_000 &&
          m.players.some((p) => p.userId === userId),
      )
      .sort((a, b) => b.phaseStartedAt - a.phaseStartedAt);
    return recent[0] ?? null;
  }

  enqueue(userId: string, mode: Mode, partyIds: string[] = []): QueueEntry {
    const me = this.requireUser(userId);
    const now = this.now();
    if (this.queueEntryOf(userId)) throw conflict('ALREADY_QUEUED', 'Вы уже в поиске.');
    if (this.activeMatchOf(userId)) throw conflict('ALREADY_IN_MATCH', 'Вы уже в матче.');
    const verdict = rankedAllowed(me, this.db.sanctions, now);
    if (!verdict.ok) {
      const code = me.cooldownUntil > now ? 'COOLDOWN' : 'RANKED_BLOCKED';
      throw conflict(code, verdict.reason ?? 'Ranked сейчас недоступен.');
    }
    if (mode === '1v1' && partyIds.length) {
      throw badRequest('PARTY_NOT_ALLOWED', 'Пати доступно только в режиме 5v5.');
    }
    const ids = [userId, ...partyIds.filter((id) => id !== userId)];
    const members = ids.map((id) => this.requireUser(id));
    for (const member of members) {
      if (member.id === userId) continue;
      if (this.queueEntryOf(member.id)) throw conflict('MEMBER_BUSY', `${member.nickname} уже в поиске.`);
      if (this.activeMatchOf(member.id)) throw conflict('MEMBER_BUSY', `${member.nickname} уже в матче.`);
      if (now - member.lastSeenAt > ONLINE_WINDOW_MS) throw conflict('MEMBER_OFFLINE', `${member.nickname} не в сети.`);
      const memberVerdict = rankedAllowed(member, this.db.sanctions, now);
      if (!memberVerdict.ok) throw conflict('MEMBER_COOLDOWN', `${member.nickname}: ${memberVerdict.reason}`);
    }
    if (mode === '5v5') {
      const error = validateParty(members.map((m) => m.elo5));
      if (error) throw badRequest('PARTY_INVALID', error);
    }
    const entry: QueueEntry = {
      id: newId('q'),
      mode,
      userIds: ids,
      joinedAt: now,
      priority: false,
    };
    this.db.queue.push(entry);
    this.sendMessage(userId, 'queue', notify.queueStarted(mode, ids.length));
    this.scanQueue();
    this.changed();
    return entry;
  }

  dequeue(userId: string): void {
    const had = this.queueEntryOf(userId);
    this.db.queue = this.db.queue.filter((q) => !q.userIds.includes(userId));
    if (had) this.changed();
  }

  /** Демо: поставить меня в очередь с N ботами рядом по ELO. */
  demoQueue(userId: string, mode: Mode, botCount: number): void {
    const me = this.requireUser(userId);
    const base = mode === '5v5' ? me.elo5 : me.elo1;
    const need = mode === '5v5' ? 9 : 1;
    const count = Math.max(0, Math.min(botCount, need));
    for (let i = 0; i < count; i++) {
      const elo = Math.max(ELO_FLOOR, base - 20 - Math.floor(Math.random() * 60));
      const bot = this.createUser({ nickname: this.uniqueNickname(), isBot: true, elo });
      this.enqueue(bot.id, mode);
    }
    this.enqueue(userId, mode);
  }

  private scanQueue(): boolean {
    const now = this.now();
    let dirty = false;
    for (const mode of ['5v5', '1v1'] as Mode[]) {
      for (;;) {
        const entries = this.db.queue.filter((q) => q.mode === mode);
        if (!entries.length) break;
        const candidates = entries.map((e) => candidateOf(e, this.db.users, mode, now));
        const picked =
          mode === '5v5'
            ? find5v5(candidates)?.map((c) => c.entry) ?? null
            : find1v1(candidates)?.map((c) => c.entry) ?? null;
        if (!picked) break;
        const sides = splitTeams(picked, this.db.users, mode);
        if (!sides) break;
        this.db.queue = this.db.queue.filter((q) => !picked.some((p) => p.id === q.id));
        this.createMatch(mode, picked, sides);
        dirty = true;
      }
    }
    for (const entry of [...this.db.queue]) {
      if (now - entry.joinedAt >= this.durations.queueMaxMs) {
        this.db.queue = this.db.queue.filter((q) => q.id !== entry.id);
        for (const id of entry.userIds) this.sendMessage(id, 'queue', notify.queueTimeout(entry.mode));
        dirty = true;
      }
    }
    return dirty;
  }

  private createMatch(mode: Mode, entries: QueueEntry[], sides: { ct: MatchPlayer[]; t: MatchPlayer[] }): Match {
    const now = this.now();
    const players = [...sides.ct, ...sides.t];
    const ctCaptain = captainOf(players, 'ct')!;
    const tCaptain = captainOf(players, 't')!;
    const ctAvg = avg(sides.ct.map((p) => p.elo));
    const tAvg = avg(sides.t.map((p) => p.elo));
    const host = ctAvg === tAvg ? (Math.random() < 0.5 ? ctCaptain : tCaptain) : ctAvg > tAvg ? ctCaptain : tCaptain;
    const acceptSeconds = Math.round(this.durations.acceptMs / 1000);
    const match: Match = {
      id: newId('m'),
      mode,
      phase: 'ACCEPTING',
      createdAt: now,
      phaseStartedAt: now,
      phaseEndsAt: now + this.durations.acceptMs,
      players,
      maps: [...MAP_POOL[mode]],
      bans: [],
      pickedMap: null,
      hostUserId: host.userId,
      hostAttempt: 0,
      roomCode: null,
      roomCodeHistory: [],
      submissions: [],
      outcome: null,
      chat: [],
      watchdogWarned: false,
      cancelReason: null,
      adminNote: null,
      parties: entries.map((e) => [...e.userIds]),
      botPlan: null,
    };
    this.db.matches.push(match);
    this.systemChat(match, `Матч найден: ${mode === '5v5' ? 'Ranked 5v5' : '1v1 Duel'}. Принятие ${acceptSeconds} сек.`);
    for (const p of players) this.sendMessage(p.userId, 'match_found', notify.matchFound(match, acceptSeconds));
    return match;
  }

  matchOrThrow(matchId: string): Match {
    const match = this.db.matches.find((m) => m.id === matchId);
    if (!match) throw notFound('MATCH_NOT_FOUND', 'Матч не найден.');
    return match;
  }

  private playerOrThrow(match: Match, userId: string): MatchPlayer {
    const player = match.players.find((p) => p.userId === userId);
    if (!player) throw forbidden('NOT_IN_MATCH', 'Вы не участник этого матча.');
    return player;
  }

  private systemChat(match: Match, text: string): void {
    match.chat.push({
      id: newId('c'),
      userId: null,
      nickname: 'SYSTEM',
      text,
      at: this.now(),
      system: true,
      channel: 'all',
    });
  }

  sendChat(matchId: string, userId: string, channel: 'all' | Side, text: string): void {
    const match = this.matchOrThrow(matchId);
    if (FINAL_PHASES.includes(match.phase)) throw conflict('CHAT_READONLY', 'Чат закрыт.');
    const me = this.playerOrThrow(match, userId);
    const actor = this.requireUser(userId);
    if (!socialAllowed(actor, this.db.sanctions, this.now())) {
      throw forbidden('CHAT_BLOCKED', 'Отправка сообщений недоступна для текущего статуса аккаунта.');
    }
    if (channel !== 'all' && channel !== me.side) throw forbidden('CHAT_FORBIDDEN', 'Нет доступа к этому чату.');
    const clean = text.trim().slice(0, 300);
    if (!clean) throw badRequest('EMPTY_MESSAGE', 'Пустое сообщение.');
    match.chat.push({
      id: newId('c'),
      userId,
      nickname: me.nickname,
      text: clean,
      at: this.now(),
      system: false,
      channel,
    });
    this.changed();
  }

  // ---------------------------------------------------------------- accept

  accept(matchId: string, userId: string): Match {
    const match = this.matchOrThrow(matchId);
    if (match.phase !== 'ACCEPTING') throw conflict('BAD_PHASE', 'Матч уже не на этапе принятия.');
    const player = this.playerOrThrow(match, userId);
    if (!player.accepted) {
      player.accepted = true;
      player.acceptedAt = this.now();
      this.changed();
    }
    this.tryAdvanceAccepting(match);
    return match;
  }

  decline(matchId: string, userId: string): Match {
    const match = this.matchOrThrow(matchId);
    if (match.phase !== 'ACCEPTING') throw conflict('BAD_PHASE', 'Матч уже не на этапе принятия.');
    const player = this.playerOrThrow(match, userId);
    this.cancelAccept(match, `Игрок ${player.nickname} отклонил матч.`, new Set([userId]));
    return match;
  }

  private tryAdvanceAccepting(match: Match): void {
    if (match.phase !== 'ACCEPTING') return;
    if (!match.players.every((p) => p.accepted)) return;
    this.startVeto(match);
  }

  private startVeto(match: Match): void {
    const now = this.now();
    match.phase = 'VETO';
    match.phaseStartedAt = now;
    match.phaseEndsAt = now + this.durations.banMs;
    this.systemChat(match, `Veto: банит ${turnSideOf(match).toUpperCase()}.`);
    this.broadcastVeto(match);
    this.changed();
  }

  private broadcastVeto(match: Match): void {
    const seconds = Math.round(this.durations.banMs / 1000);
    const captain = captainOfTurn(match);
    const otherCaptain = captainOf(
      match.players,
      turnSideOf(match) === 'ct' ? 't' : 'ct',
    );
    for (const p of match.players) {
      if (captain?.userId === p.userId) this.sendMessage(p.userId, 'veto', notify.vetoTurn(match, seconds));
      else if (otherCaptain?.userId === p.userId) this.sendMessage(p.userId, 'veto', notify.vetoWaiting(match, seconds));
    }
  }

  banMap(matchId: string, userId: string, map: string): Match {
    const match = this.matchOrThrow(matchId);
    if (match.phase !== 'VETO' || match.pickedMap) throw conflict('BAD_PHASE', 'Сейчас не этап выбора карты.');
    const captain = captainOfTurn(match);
    if (!captain || captain.userId !== userId) throw forbidden('NOT_YOUR_TURN', 'Сейчас банит другой капитан.');
    if (!match.maps.includes(map)) throw badRequest('UNKNOWN_MAP', 'Неизвестная карта.');
    if (match.bans.some((b) => b.map === map)) throw conflict('ALREADY_BANNED', 'Карта уже забана.');
    this.applyBan(match, map, turnSideOf(match), userId, false);
    return match;
  }

  private applyBan(match: Match, map: string, side: Side, userId: string, auto: boolean): void {
    const now = this.now();
    match.bans.push({ map, side, userId, auto, at: now });
    const remaining = match.maps.filter((m) => !match.bans.some((b) => b.map === m));
    this.systemChat(
      match,
      `${auto ? 'Тайм-аут: ' : ''}${side.toUpperCase()} банит «${map}». Осталось карт: ${remaining.length}.`,
    );
    if (remaining.length === 1) {
      match.pickedMap = remaining[0];
      this.startRoomSetup(match);
    } else {
      match.phaseStartedAt = now;
      match.phaseEndsAt = now + this.durations.banMs;
      this.broadcastVeto(match);
    }
    this.changed();
  }

  private startRoomSetup(match: Match): void {
    const now = this.now();
    match.phase = 'ROOM_SETUP';
    match.phaseStartedAt = now;
    match.phaseEndsAt = now + this.durations.roomMs;
    match.hostAttempt = 0;
    this.systemChat(match, `Карта: ${match.pickedMap}. HOST: ${this.userById(match.hostUserId)?.nickname ?? '?'}.`);
    this.broadcastRoom(match);
    this.changed();
  }

  private broadcastRoom(match: Match): void {
    const hostNickname = this.userById(match.hostUserId)?.nickname ?? '?';
    for (const p of match.players) {
      if (p.userId === match.hostUserId) this.sendMessage(p.userId, 'room_host', notify.roomHost(match, this.durations.roomMs));
      else this.sendMessage(p.userId, 'room_wait', notify.roomWaiting(match, hostNickname, this.durations.roomMs));
    }
  }

  publishRoom(matchId: string, userId: string, code: string): Match {
    const match = this.matchOrThrow(matchId);
    if (match.phase !== 'ROOM_SETUP') throw conflict('BAD_PHASE', 'Комната уже не создаётся.');
    if (match.hostUserId !== userId) throw forbidden('NOT_HOST', 'Код публикует только HOST.');
    const normalized = code.trim().toUpperCase();
    if (!ROOM_CODE_RE.test(normalized)) throw badRequest('BAD_CODE', 'Код должен быть в формате CLUTCH-XXXX.');
    if (match.roomCode && match.roomCode !== normalized) {
      match.roomCodeHistory.push({ code: match.roomCode, at: this.now() });
    }
    match.roomCode = normalized;
    this.startInProgress(match);
    return match;
  }

  private startInProgress(match: Match): void {
    const now = this.now();
    match.phase = 'IN_PROGRESS';
    match.phaseStartedAt = now;
    match.phaseEndsAt = null;
    match.watchdogWarned = false;
    match.botPlan = this.planBotResult(match);
    this.systemChat(match, `Комната создана. Код: ${match.roomCode ?? '—'}.`);
    for (const p of match.players) {
      this.sendMessage(p.userId, 'in_progress', notify.roomPublished(match, match.roomCode ?? '—'));
    }
    this.changed();
  }

  private planBotResult(match: Match): { ctScore: number; tScore: number } | null {
    if (!match.players.some((p) => this.userById(p.userId)?.isBot)) return null;
    const { target } = GAME_FORMAT[match.mode];
    const ctWins = Math.random() < 0.5;
    const loser = Math.floor(Math.random() * (target - 1));
    return ctWins ? { ctScore: target, tScore: loser } : { ctScore: loser, tScore: target };
  }

  // --------------------------------------------------------------- results

  private toCt(side: Side, our: number, their: number) {
    return side === 'ct' ? { ctScore: our, tScore: their } : { ctScore: their, tScore: our };
  }

  private fromCt(side: Side, ctScore: number, tScore: number) {
    return side === 'ct' ? { our: ctScore, their: tScore } : { our: tScore, their: ctScore };
  }

  submitResult(
    matchId: string,
    userId: string,
    input: { won: boolean; ourScore: number; theirScore: number; uploadId?: string | null },
  ): Match {
    const match = this.matchOrThrow(matchId);
    this.applySubmission(match, userId, input, false);
    return match;
  }

  confirmOpponent(matchId: string, userId: string): Match {
    const match = this.matchOrThrow(matchId);
    const me = this.playerOrThrow(match, userId);
    const other = match.submissions.find((s) => s.side !== me.side);
    if (!other) throw conflict('NOTHING_TO_CONFIRM', 'Соперник ещё не указал результат.');
    const own = this.fromCt(me.side, other.ctScore, other.tScore);
    this.applySubmission(
      match,
      userId,
      { won: own.our > own.their, ourScore: own.our, theirScore: own.their, uploadId: null },
      true,
    );
    return match;
  }

  dispute(matchId: string, userId: string, uploadId: string | null = null): Match {
    const match = this.matchOrThrow(matchId);
    const me = this.playerOrThrow(match, userId);
    if (match.phase !== 'RESULT_PENDING' && match.phase !== 'IN_PROGRESS') {
      throw conflict('BAD_PHASE', 'Спор сейчас невозможен.');
    }
    if (!match.submissions.length) throw conflict('NOTHING_TO_DISPUTE', 'Сначала должен быть отправлен результат.');
    if (uploadId) {
      this.assertUpload(userId, uploadId, match.id, 'DISPUTE');
      this.systemChat(match, `⚖️ ${me.nickname} приложил скриншот Scoreboard к спору.`);
    }
    this.toDisputed(match, 'Результаты не совпали.');
    return match;
  }

  /** Проверка, что файл принадлежит игроку и относится к этому матчу. */
  private assertUpload(userId: string, uploadId: string, matchId: string, kind: 'RESULT' | 'DISPUTE' | 'AVATAR') {
    const upload = this.db.uploads.find((u) => u.id === uploadId);
    if (!upload) throw notFound('UPLOAD_NOT_FOUND', 'Файл не найден.');
    if (upload.userId !== userId) throw forbidden('NOT_YOUR_UPLOAD', 'Файл загружен другим игроком.');
    if (upload.matchId && upload.matchId !== matchId) {
      throw badRequest('UPLOAD_MATCH_MISMATCH', 'Файл относится к другому матчу.');
    }
    if (!upload.matchId) upload.matchId = matchId;
    if (kind !== 'AVATAR' && upload.kind === 'AVATAR') {
      throw badRequest('WRONG_UPLOAD_KIND', 'Ожидается скриншот матча.');
    }
    return upload;
  }

  private applySubmission(
    match: Match,
    userId: string,
    input: { won: boolean; ourScore: number; theirScore: number; uploadId?: string | null },
    confirm: boolean,
  ): void {
    const now = this.now();
    if (match.phase !== 'IN_PROGRESS' && match.phase !== 'RESULT_PENDING') {
      throw conflict('BAD_PHASE', 'Матч не в стадии ввода результата.');
    }
    const me = this.playerOrThrow(match, userId);
    if (match.submissions.some((s) => s.userId === userId)) {
      throw conflict('ALREADY_SUBMITTED', 'Вы уже отправили результат.');
    }
    if (match.mode === '5v5') {
      const captain = captainOf(match.players, me.side);
      if (captain?.userId !== userId) throw forbidden('NOT_CAPTAIN', 'Результат в 5v5 вводит капитан команды.');
    }
    const { ourScore, theirScore } = input;
    if (!confirm) {
      const error = validateScore(match.mode, ourScore, theirScore);
      if (error) throw badRequest('BAD_SCORE', error);
      if (input.won !== ourScore > theirScore) {
        throw badRequest('BAD_SCORE', 'Счёт не совпадает с выбранным победителем.');
      }
    }
    const { ctScore, tScore } = this.toCt(me.side, ourScore, theirScore);
    let uploadId: string | null = null;
    if (input.uploadId) {
      uploadId = this.assertUpload(userId, input.uploadId, match.id, 'RESULT').id;
    }
    match.submissions.push({ userId, side: me.side, ctScore, tScore, at: now, uploadId });

    const opponent = match.submissions.find((s) => s.side !== me.side);
    if (opponent) {
      if (opponent.ctScore === ctScore && opponent.tScore === tScore) {
        this.finalize(match, ctScore, tScore);
      } else {
        this.toDisputed(match, 'Результаты не совпали.');
      }
      return;
    }
    match.phase = 'RESULT_PENDING';
    match.phaseStartedAt = now;
    match.phaseEndsAt = now + this.durations.resultMs;
    this.systemChat(match, `${me.nickname} отправил результат ${ctScore}:${tScore}. Ожидание подтверждения соперником.`);
    for (const p of match.players) {
      if (p.side === me.side) continue;
      this.sendMessage(p.userId, 'result_awaiting', notify.resultAwaiting(match, me.nickname, ctScore, tScore));
    }
    this.changed();
  }

  private toDisputed(match: Match, reason: string): void {
    const now = this.now();
    match.phase = 'DISPUTED';
    match.phaseStartedAt = now;
    match.phaseEndsAt = now + this.durations.disputeMs;
    const minutes = Math.round(this.durations.disputeMs / 60_000);
    this.systemChat(match, `⚖️ ${reason} Окно скриншотов: ${minutes} мин.`);
    for (const p of match.players) this.sendMessage(p.userId, 'disputed', notify.disputeOpened(minutes));
    this.changed();
  }

  private toAdmin(match: Match, note: string): void {
    const now = this.now();
    match.phase = 'AWAITING_ADMIN';
    match.phaseStartedAt = now;
    match.phaseEndsAt = null;
    match.adminNote = note;
    this.systemChat(match, `🛡 ${note}`);
    for (const p of match.players) this.sendMessage(p.userId, 'admin', notify.toAdmin(note));
    this.changed();
  }

  private finalize(match: Match, ctScore: number, tScore: number): void {
    if (match.outcome) return;
    const now = this.now();
    const winner: Side = ctScore > tScore ? 'ct' : 't';
    const elo = match.players.map((p) => {
      const user = this.requireUser(p.userId);
      const before = match.mode === '5v5' ? user.elo5 : user.elo1;
      const result = applyElo(match.mode, before, p.side === winner);
      if (match.mode === '5v5') {
        user.elo5 = result.after;
        user.bestElo5 = Math.max(user.bestElo5, result.after);
      } else {
        user.elo1 = result.after;
        user.bestElo1 = Math.max(user.bestElo1, result.after);
      }
      user.stats[match.mode].played += 1;
      if (p.side === winner) user.stats[match.mode].wins += 1;
      else user.stats[match.mode].losses += 1;
      user.cooldownUntil = 0;
      return { userId: p.userId, before, after: result.after, delta: result.delta, floorProtection: result.floorProtection };
    });
    match.outcome = { winner, ctScore, tScore, at: now, elo };
    match.phase = 'COMPLETED';
    match.phaseStartedAt = now;
    match.phaseEndsAt = null;
    this.systemChat(match, `Матч завершён: ${ctScore}:${tScore}. Победила сторона ${winner.toUpperCase()}.`);
    for (const p of match.players) {
      const change = elo.find((e) => e.userId === p.userId)!;
      this.sendMessage(
        p.userId,
        'result',
        notify.resultFinal(match, p.side === winner, change.delta, change.floorProtection, ctScore, tScore),
      );
    }
    this.changed();
  }

  // ------------------------------------------------------------ lifecycle

  leaveMatch(matchId: string, userId: string): Match {
    const match = this.matchOrThrow(matchId);
    if (FINAL_PHASES.includes(match.phase)) throw conflict('MATCH_FINISHED', 'Матч уже завершён.');
    const me = this.playerOrThrow(match, userId);
    const now = this.now();
    if (match.phase === 'ACCEPTING') {
      this.cancelAccept(match, `Игрок ${me.nickname} отклонил матч.`, new Set([userId]));
      return match;
    }
    if (match.phase === 'VETO' || match.phase === 'ROOM_SETUP') {
      me.accepted = false;
      this.setCooldown(userId, LEAVE_EARLY_COOLDOWN_MS, now);
      this.cancelMatchInternal(match, `Игрок ${me.nickname} покинул матч до его начала (6 ч cooldown).`);
      return match;
    }
    this.setCooldown(userId, LEAVE_MATCH_COOLDOWN_MS, now);
    this.toAdmin(match, `Игрок ${me.nickname} покинул матч во время игры (12 ч cooldown).`);
    return match;
  }

  private setCooldown(userId: string, ms: number, now: number): void {
    const user = this.userById(userId);
    if (!user) return;
    user.cooldownUntil = Math.max(user.cooldownUntil, now + ms);
    const minutes = Math.round(ms / 60_000);
    this.sendMessage(userId, 'cooldown', notify.missPenalty(minutes));
    this.changed();
  }

  private cancelAccept(match: Match, reason: string, missed: Set<string>): void {
    const now = this.now();
    match.phase = 'CANCELLED';
    match.phaseStartedAt = now;
    match.phaseEndsAt = null;
    match.cancelReason = reason;
    this.systemChat(match, reason);
    for (const p of match.players) this.sendMessage(p.userId, 'cancelled', notify.matchCancelled(reason));
    for (const party of match.parties) {
      if (party.length === 1) {
        const accepted = match.players.find((p) => p.userId === party[0])?.accepted;
        if (accepted) this.requeue(party, match.mode, now);
        else this.registerMiss(party[0], now);
      } else {
        this.requeue(party, match.mode, now);
      }
    }
    for (const id of missed) {
      const inParty = match.parties.some((p) => p.length > 1 && p.includes(id));
      if (inParty) continue;
      if (!match.players.find((p) => p.userId === id)?.accepted) this.registerMiss(id, now);
    }
    this.changed();
  }

  private requeue(userIds: string[], mode: Mode, now: number): void {
    for (const id of userIds) {
      if (this.activeMatchOf(id) || this.queueEntryOf(id)) return;
      const user = this.userById(id);
      if (!user || user.cooldownUntil > now) return;
    }
    this.db.queue.push({ id: newId('q'), mode, userIds: [...userIds], joinedAt: now, priority: true });
  }

  private registerMiss(userId: string, now: number): void {
    const user = this.userById(userId);
    if (!user) return;
    user.acceptMisses = user.acceptMisses.filter((t) => now - t < ACCEPT_MISS_WINDOW_MS);
    user.acceptMisses.push(now);
    if (user.acceptMisses.length >= 2) {
      user.cooldownUntil = Math.max(user.cooldownUntil, now + this.durations.acceptCooldownMs);
      const minutes = Math.round(this.durations.acceptCooldownMs / 60_000);
      this.sendMessage(userId, 'cooldown', notify.missPenalty(minutes));
    }
    this.changed();
  }

  private cancelMatchInternal(match: Match, reason: string): void {
    const now = this.now();
    match.phase = 'CANCELLED';
    match.phaseStartedAt = now;
    match.phaseEndsAt = null;
    match.cancelReason = reason;
    this.systemChat(match, reason);
    for (const p of match.players) this.sendMessage(p.userId, 'cancelled', notify.matchCancelled(reason));
    this.changed();
  }

  adminResolve(matchId: string, ctScore: number, tScore: number, reason: string): Match {
    const match = this.matchOrThrow(matchId);
    if (FINAL_PHASES.includes(match.phase)) throw conflict('MATCH_FINISHED', 'Матч уже завершён.');
    const error = validateScore(match.mode, ctScore, tScore);
    if (error) throw badRequest('BAD_SCORE', error);
    match.adminNote = reason;
    this.finalize(match, ctScore, tScore);
    return match;
  }

  adminCancel(matchId: string, reason: string): Match {
    const match = this.matchOrThrow(matchId);
    if (FINAL_PHASES.includes(match.phase)) throw conflict('MATCH_FINISHED', 'Матч уже завершён.');
    this.cancelMatchInternal(match, reason);
    return match;
  }

  adminMatches(): Match[] {
    return this.db.matches
      .filter((m) => !FINAL_PHASES.includes(m.phase) || this.now() - m.phaseStartedAt < 10 * 60_000)
      .sort((a, b) => b.phaseStartedAt - a.phaseStartedAt);
  }

  // ------------------------------------------------------------------ tick

  tick(): void {
    const now = this.now();
    let dirty = this.pruneExpired(now);
    dirty = this.expireSanctions(now) || dirty;
    dirty = this.social.pruneMessages() || dirty;
    dirty = this.karma.prune() || dirty;
    dirty = this.uploads.prune() || dirty;
    dirty = this.scanQueue() || dirty;
    for (const match of [...this.db.matches]) {
      if (FINAL_PHASES.includes(match.phase)) continue;
      if (this.autopilot(match, now)) dirty = true;
      if (this.enforce(match, now)) dirty = true;
    }
    if (dirty) this.changed();
  }

  private expireSanctions(now: number): boolean {
    let dirty = false;
    for (const sanction of this.db.sanctions) {
      if (sanction.status === 'ACTIVE' && sanction.expiresAt !== null && sanction.expiresAt <= now) {
        sanction.status = 'EXPIRED';
        dirty = true;
      }
    }
    return dirty;
  }

  private pruneExpired(now: number): boolean {
    let dirty = false;
    const sessions = this.db.sessions.length;
    this.db.sessions = this.db.sessions.filter((s) => s.expiresAt >= now);
    if (this.db.sessions.length !== sessions) dirty = true;
    const links = this.db.loginLinks.length;
    this.db.loginLinks = this.db.loginLinks.filter((l) => l.expiresAt >= now);
    if (this.db.loginLinks.length !== links) dirty = true;
    return dirty;
  }

  private enforce(match: Match, now: number): boolean {
    if (match.phase === 'ACCEPTING') {
      if (match.phaseEndsAt !== null && now >= match.phaseEndsAt) {
        const missed = new Set(match.players.filter((p) => !p.accepted).map((p) => p.userId));
        this.cancelAccept(match, 'Не все игроки приняли матч за отведённое время.', missed);
        return true;
      }
      return false;
    }
    if (match.phase === 'VETO') {
      if (match.phaseEndsAt !== null && now >= match.phaseEndsAt && !match.pickedMap) {
        const side = turnSideOf(match);
        const remaining = match.maps.filter((m) => !match.bans.some((b) => b.map === m));
        const map = remaining[Math.floor(Math.random() * remaining.length)];
        const captain = captainOfTurn(match);
        this.applyBan(match, map, side, captain?.userId ?? '', true);
        if (captain) this.sendMessage(captain.userId, 'veto_auto', notify.vetoAutoBanned(map));
        return true;
      }
      return false;
    }
    if (match.phase === 'ROOM_SETUP') {
      if (match.phaseEndsAt !== null && now >= match.phaseEndsAt) {
        if (match.hostAttempt === 0) {
          const newHost = this.otherCaptain(match);
          match.hostAttempt = 1;
          match.hostUserId = newHost.userId;
          match.phaseStartedAt = now;
          match.phaseEndsAt = now + this.durations.roomMs;
          this.systemChat(match, `HOST не создал комнату вовремя. HOST: ${newHost.nickname}. Ещё 5 минут.`);
          this.broadcastRoom(match);
        } else {
          this.toAdmin(match, 'Комната не создана ни одним из капитанов.');
        }
        return true;
      }
      return false;
    }
    if (match.phase === 'IN_PROGRESS') {
      let dirty = false;
      if (!match.watchdogWarned && now - match.phaseStartedAt >= this.durations.watchdogWarnMs) {
        match.watchdogWarned = true;
        this.systemChat(match, 'Напоминание: матч идёт 90 минут, отправьте результат.');
        for (const p of match.players) {
          this.sendMessage(p.userId, 'watchdog', { text: '⏰ Матч идёт 90 минут. Введите результат.', buttons: [] });
        }
        dirty = true;
      }
      if (now - match.phaseStartedAt >= this.durations.watchdogKillMs) {
        this.toAdmin(match, 'Матч завис: 120 минут без результата.');
        dirty = true;
      }
      return dirty;
    }
    if (match.phase === 'RESULT_PENDING' || match.phase === 'DISPUTED') {
      if (match.phaseEndsAt !== null && now >= match.phaseEndsAt) {
        this.toAdmin(
          match,
          match.phase === 'DISPUTED' ? 'Окно спора истекло.' : 'Соперник не подтвердил результат за 15 минут.',
        );
        return true;
      }
      return false;
    }
    return false;
  }

  private otherCaptain(match: Match): MatchPlayer {
    const host = match.players.find((p) => p.userId === match.hostUserId)!;
    const otherSide: Side = host.side === 'ct' ? 't' : 'ct';
    return captainOf(match.players, otherSide)!;
  }

  private randomRoomCode(): string {
    return `CLUTCH-${1000 + Math.floor(Math.random() * 9000)}`;
  }

  private autopilot(match: Match, now: number): boolean {
    const isBot = (id: string) => this.userById(id)?.isBot === true;
    if (!match.players.some((p) => isBot(p.userId))) return false;
    const elapsed = now - match.phaseStartedAt;

    if (match.phase === 'ACCEPTING') {
      let dirty = false;
      for (const p of match.players) {
        if (!p.accepted && isBot(p.userId) && elapsed >= 600) {
          p.accepted = true;
          p.acceptedAt = now;
          dirty = true;
        }
      }
      if (dirty) this.tryAdvanceAccepting(match);
      return dirty;
    }

    if (match.phase === 'VETO' && !match.pickedMap && elapsed >= 900) {
      const captain = captainOfTurn(match);
      if (captain && isBot(captain.userId)) {
        const remaining = match.maps.filter((m) => !match.bans.some((b) => b.map === m));
        const map = remaining[Math.floor(Math.random() * remaining.length)];
        this.applyBan(match, map, turnSideOf(match), captain.userId, false);
        return true;
      }
      return false;
    }

    if (match.phase === 'ROOM_SETUP' && elapsed >= 1200) {
      if (isBot(match.hostUserId)) {
        this.publishRoom(match.id, match.hostUserId, this.randomRoomCode());
        return true;
      }
      return false;
    }

    if (match.phase === 'IN_PROGRESS' || match.phase === 'RESULT_PENDING') {
      const botCaptainSides = (['ct', 't'] as Side[]).filter((side) => {
        const captain = match.mode === '5v5' ? captainOf(match.players, side) : match.players.find((p) => p.side === side);
        return !!captain && isBot(captain.userId);
      });
      if (!botCaptainSides.length) return false;

      if (botCaptainSides.length === 2) {
        if (!match.botPlan || elapsed < 2000) return false;
        const side = botCaptainSides.find((s) => !match.submissions.some((sub) => sub.side === s));
        if (!side) return false;
        const captain =
          match.mode === '5v5'
            ? captainOf(match.players, side)!
            : match.players.find((p) => p.side === side)!;
        const own = this.fromCt(side, match.botPlan.ctScore, match.botPlan.tScore);
        this.applySubmission(
          match,
          captain.userId,
          { won: own.our > own.their, ourScore: own.our, theirScore: own.their },
          false,
        );
        return true;
      }

      // Один капитан — бот: подтверждает результат человека.
      const botSide = botCaptainSides[0];
      const opponentSubmission = match.submissions.find((s) => s.side !== botSide);
      if (!opponentSubmission || elapsed < 1200) return false;
      const captain =
        match.mode === '5v5'
          ? captainOf(match.players, botSide)!
          : match.players.find((p) => p.side === botSide)!;
      const own = this.fromCt(botSide, opponentSubmission.ctScore, opponentSubmission.tScore);
      this.applySubmission(
        match,
        captain.userId,
        { won: own.our > own.their, ourScore: own.our, theirScore: own.their },
        true,
      );
      return true;
    }

    return false;
  }

  // ---------------------------------------------------------------- админ

  accountStatusOf(user: User): AccountStatus {
    return accountStatus(user, this.db.sanctions, this.now());
  }

  issueSanction(
    actorId: string,
    input: { userId: string; level: SanctionLevel; reason: string; durationMs: number | null },
  ): Sanction {
    const user = this.requireUser(input.userId);
    if (user.role === 'OWNER') throw forbidden('OWNER_PROTECTED', 'Роль OWNER защищена от санкций.');
    const reason = input.reason.trim();
    if (reason.length < 3) throw badRequest('REASON_REQUIRED', 'Укажите причину санкции.');
    const now = this.now();
    const sanction: Sanction = {
      id: newId('sanction'),
      userId: input.userId,
      level: input.level,
      reason,
      issuedBy: actorId,
      startsAt: now,
      expiresAt: input.durationMs && input.durationMs > 0 ? now + input.durationMs : null,
      status: 'ACTIVE',
      liftedBy: null,
    };
    this.db.sanctions.unshift(sanction);
    this.audit({
      actorId,
      action: 'players.sanction',
      targetType: 'user',
      targetId: input.userId,
      reason,
      meta: { level: input.level },
    });
    this.sendMessage(input.userId, 'sanction', {
      text: `🛡 Санкция: ${input.level}\nПричина: ${reason}\nАпелляция — через Support Center (категория penalty).`,
      buttons: [],
    });
    this.changed();
    return sanction;
  }

  liftSanction(actorId: string, sanctionId: string, reason: string): Sanction {
    const sanction = this.db.sanctions.find((s) => s.id === sanctionId);
    if (!sanction) throw notFound('SANCTION_NOT_FOUND', 'Санкция не найдена.');
    if (sanction.status !== 'ACTIVE') throw conflict('SANCTION_CLOSED', 'Санкция уже не активна.');
    sanction.status = 'LIFTED';
    sanction.liftedBy = actorId;
    this.audit({
      actorId,
      action: 'players.sanction.lift',
      targetType: 'user',
      targetId: sanction.userId,
      reason,
    });
    this.changed();
    return sanction;
  }

  setRole(actorId: string, userId: string, role: Role): User {
    const user = this.requireUser(userId);
    if (user.role === 'OWNER' && role !== 'OWNER') {
      throw forbidden('OWNER_PROTECTED', 'Роль OWNER нельзя снять.');
    }
    user.role = role;
    this.audit({
      actorId,
      action: 'staff.roles.edit',
      targetType: 'user',
      targetId: userId,
      meta: { role },
    });
    this.changed();
    return user;
  }

  adminStats() {
    const now = this.now();
    const activeSanctionCount = this.db.sanctions.filter(
      (s) => s.status === 'ACTIVE' && (s.expiresAt === null || s.expiresAt > now),
    ).length;
    return {
      users: this.db.users.filter((u) => !u.isBot).length,
      bots: this.db.users.filter((u) => u.isBot).length,
      online: this.db.users.filter((u) => now - u.lastSeenAt < 5 * 60_000).length,
      inQueue: this.db.queue.reduce((sum, q) => sum + q.userIds.length, 0),
      activeMatches: this.db.matches.filter((m) => ACTIVE_PHASES.includes(m.phase)).length,
      needingStaff: this.db.matches.filter((m) => m.phase === 'AWAITING_ADMIN' || m.phase === 'DISPUTED').length,
      tournaments: this.db.tournaments.length,
      openTournaments: this.db.tournaments.filter((t) => t.status === 'REGISTRATION OPEN').length,
      uploads: this.db.uploads.filter((u) => u.deletedAt === null).length,
      activeSanctions: activeSanctionCount,
      friends: this.db.friendships.length,
      messages: this.db.directMessages.length,
    };
  }

  adminUsers(query: string) {
    const q = query.trim().toLowerCase();
    const now = this.now();
    return this.db.users
      .filter((u) =>
        q
          ? u.nickname.toLowerCase().includes(q) ||
            (u.telegramId ?? '').includes(q) ||
            (u.cfProfileId ?? '').toLowerCase().includes(q)
          : true,
      )
      .sort((a, b) => Number(b.isBot) - Number(a.isBot) || a.nickname.localeCompare(b.nickname))
      .slice(0, 100)
      .map((u) => ({
        id: u.id,
        nickname: u.nickname,
        telegramId: u.telegramId,
        role: u.role,
        isBot: u.isBot,
        elo5: u.elo5,
        elo1: u.elo1,
        karma: u.karma.value,
        karmaCategory: u.karma.category,
        status: accountStatus(u, this.db.sanctions, now),
        online: now - u.lastSeenAt < 5 * 60_000,
        createdAt: u.createdAt,
        sanctions: this.db.sanctions
          .filter((s) => s.userId === u.id)
          .slice(0, 5)
          .map((s) => ({ id: s.id, level: s.level, reason: s.reason, status: s.status, expiresAt: s.expiresAt })),
      }));
  }

  // ----------------------------------------------------------------- views

  snapshot(userId: string): Snapshot {
    const now = this.now();
    const user = this.requireUser(userId);
    const entry = this.queueEntryOf(userId);
    const match = this.currentMatch(userId);
    return {
      serverNow: now,
      me: toMeView(user, {
        queueMode: entry?.mode ?? null,
        matchId: match && ACTIVE_PHASES.includes(match.phase) ? match.id : null,
        status: this.accountStatusOf(user),
        friends: this.db.friendships.filter((f) => f.aId === user.id || f.bId === user.id).length,
      }),
      queue: entry
        ? {
            mode: entry.mode,
            joinedAt: entry.joinedAt,
            endsAt: entry.joinedAt + this.durations.queueMaxMs,
            elapsedSec: Math.floor((now - entry.joinedAt) / 1000),
            range: searchRange((now - entry.joinedAt) / 1000),
            partySize: entry.userIds.length,
            playersInQueue: this.db.queue.filter((q) => q.mode === entry.mode).reduce((s, q) => s + q.userIds.length, 0),
          }
        : null,
      match: match ? toMatchView(match, userId, now) : null,
    };
  }

  history(userId: string): HistoryItem[] {
    const out: HistoryItem[] = [];
    for (const match of this.db.matches) {
      if (!match.outcome) continue;
      const me = match.players.find((p) => p.userId === userId);
      if (!me) continue;
      const change = match.outcome.elo.find((e) => e.userId === userId);
      if (!change) continue;
      const own = this.fromCt(me.side, match.outcome.ctScore, match.outcome.tScore);
      out.push({
        matchId: match.id,
        mode: match.mode,
        map: match.pickedMap,
        playedAt: match.outcome.at,
        ourScore: own.our,
        theirScore: own.their,
        won: me.side === match.outcome.winner,
        eloBefore: change.before,
        eloAfter: change.after,
        delta: change.delta,
        floorProtection: change.floorProtection,
      });
    }
    return out.sort((a, b) => b.playedAt - a.playedAt).slice(0, 50);
  }
}
