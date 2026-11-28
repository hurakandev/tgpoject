import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULT_DURATIONS, type AppOptions, type Config, type Durations } from './config';
import { GameError, badRequest, forbidden, unauthorized } from './errors';
import { Game } from './game';
import {
  Router,
  clientIp,
  errorBody,
  extractToken,
  json,
  readJson,
  readMultipart,
  type Ctx,
} from './http';
import { Store, newId, sleep } from './infra';
import { buildCallbackData, parseCallbackData, parseUnsignedInitData, verifyInitData } from './telegram';
import { emptyDb, type BotMessage, type Db, type Role, type UploadKind, type User } from './types';
import { createPrismaStore, prismaAvailable } from './store/prisma-store';
import type { Persistence } from './store/persistence';

export interface AppHandle {
  server: http.Server;
  game: Game;
  store: Persistence<Db>;
  config: Config & { devMode: boolean; botUsername: string | null; driver: string };
  listen(port: number): Promise<number>;
  close(): Promise<void>;
  tick(): void;
}

const STAFF_ROLES: Role[] = ['MODERATOR', 'ADMIN', 'OWNER'];
const ADMIN_ROLES: Role[] = ['ADMIN', 'OWNER'];

export function createApp(opts: AppOptions = {}): AppHandle {
  const now = opts.now ?? (() => Date.now());
  const durations: Durations = { ...DEFAULT_DURATIONS, ...opts.durations };
  const dataDir = path.join(process.cwd(), 'server', 'data');
  const dataFile =
    opts.dataFile === undefined ? path.join(dataDir, 'db.json') : opts.dataFile;
  const uploadsDir = opts.uploadsDir ?? path.join(dataDir, 'uploads');
  const botToken = opts.botToken ?? process.env.TELEGRAM_BOT_TOKEN ?? null;
  const botUsername = process.env.BOT_USERNAME ?? null;
  const adminKey = opts.adminKey ?? process.env.ADMIN_KEY ?? 'dev-admin';
  const devMode = process.env.DEV_MODE !== '0';
  const uploadSecret = process.env.UPLOAD_SECRET ?? createHash('sha256').update(`uploads:${adminKey}`).digest('hex');

  const requestedDriver = (opts.driver ?? process.env.DB_DRIVER ?? 'json') as 'json' | 'mysql';
  const driver = requestedDriver === 'mysql' && prismaAvailable() ? 'mysql' : 'json';
  const store: Persistence<Db> =
    driver === 'mysql' ? createPrismaStore(process.env.DATABASE_URL ?? '') : new Store<Db>(dataFile, emptyDb);

  const config = { durations, botToken, adminKey, devMode, botUsername, driver };

  const clients = new Map<string, Set<http.ServerResponse>>();

  function snapshotFor(userId: string) {
    try {
      return game.snapshot(userId);
    } catch {
      return null;
    }
  }

  function writeSnapshot(res: http.ServerResponse, userId: string): void {
    const snapshot = snapshotFor(userId);
    if (snapshot) res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
  }

  function broadcast(): void {
    for (const [userId, sockets] of clients) {
      for (const res of sockets) writeSnapshot(res, userId);
    }
  }

  function sendToTelegram(message: BotMessage): void {
    if (!botToken || !message.telegramId) return;
    let flat = 0;
    const inline_keyboard = message.buttons.map((row) =>
      row.map((button) => ({ text: button.text, callback_data: buildCallbackData(message.id, flat++) })),
    );
    void fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: message.telegramId,
        text: message.text,
        reply_markup: inline_keyboard.length ? { inline_keyboard } : undefined,
      }),
    }).catch(() => undefined);
  }

  const game = new Game({
    store,
    now,
    durations,
    uploadsDir,
    uploadSecret,
    log: (message) => console.warn(`[uploads] ${message}`),
    onChange: broadcast,
    onSend: sendToTelegram,
  });

  const timer =
    opts.ticker === false
      ? null
      : setInterval(() => {
          try {
            game.tick();
          } catch (error) {
            console.error('[tick]', error);
          }
        }, opts.tickMs ?? 250);
  timer?.unref?.();

  // ------------------------------------------------------------------ роутер

  const router = new Router();

  const sessionUser = (ctx: Ctx): User | null => (ctx.token ? game.resolveSession(ctx.token) : null);

  const requireUser = (ctx: Ctx): User => {
    const user = sessionUser(ctx);
    if (!user) throw unauthorized();
    return user;
  };

  const hasAdminKey = (ctx: Ctx): boolean => ctx.req.headers['x-admin-key'] === adminKey;

  /** Персонал из admin-key: системный OWNER-аккаунт (ТЗ п. 16.1: OWNER защищён). */
  const adminActor = (): User => {
    const existing = store.data.users.find((u) => u.role === 'OWNER' && !u.isBot);
    return existing ?? game.createUser({ nickname: 'admin', role: 'OWNER' });
  };

  const requireStaff = (ctx: Ctx): User | null => {
    if (hasAdminKey(ctx)) return null;
    const user = requireUser(ctx);
    if (!STAFF_ROLES.includes(user.role)) throw forbidden('STAFF_ONLY', 'Доступно только персоналу.');
    return user;
  };

  const staffActorId = (ctx: Ctx): string => {
    if (hasAdminKey(ctx)) return adminActor().id;
    const user = requireUser(ctx);
    if (!ADMIN_ROLES.includes(user.role)) throw forbidden('ADMIN_ONLY', 'Требуются права ADMIN.');
    return user.id;
  };

  const requireDev = (): void => {
    if (!devMode) throw forbidden('DEV_DISABLED', 'Dev-режим отключён.');
  };

  router.add('GET', '/api/v1/health', () => ({ ok: true, now: now(), driver }));

  router.add('GET', '/api/v1/config', () => ({
    devMode,
    botUsername,
    driver,
    deepLinkTemplate: botUsername ? `https://t.me/${botUsername}?start=login_%s` : null,
  }));

  // --- авторизация

  router.add('POST', '/api/v1/auth/telegram', (ctx) => {
    const initData = String(ctx.body?.initData ?? '');
    if (!initData) throw badRequest('NO_INIT_DATA', 'Не передан initData.');
    const profile = botToken ? verifyInitData(initData, botToken) : devMode ? parseUnsignedInitData(initData) : null;
    if (!profile) throw unauthorized('Не удалось проверить данные Telegram.');
    const user = game.upsertTelegramUser(profile);
    const token = game.createSession(user.id);
    return { token, me: game.snapshot(user.id).me };
  });

  router.add('POST', '/api/v1/auth/link/request', () => {
    const link = game.requestLoginLink();
    return {
      loginId: link.id,
      code: link.code,
      expiresAt: link.expiresAt,
      deepLink: botUsername ? `https://t.me/${botUsername}?start=login_${link.id}` : null,
    };
  });

  router.add('POST', '/api/v1/auth/link/poll', (ctx) => {
    const loginId = String(ctx.body?.loginId ?? '');
    if (!loginId) throw badRequest('NO_LOGIN_ID', 'Не передан loginId.');
    const result = game.pollLoginLink(loginId);
    if (result.status !== 'ok') return { status: 'pending' as const };
    return { status: 'ok' as const, token: result.token, me: game.snapshot(result.userId).me };
  });

  router.add('POST', '/api/v1/auth/dev', (ctx) => {
    requireDev();
    const nickname = String(ctx.body?.nickname ?? '').trim();
    if (nickname.length < 2 || nickname.length > 24) throw badRequest('BAD_NICKNAME', 'Никнейм: 2–24 символа.');
    const existing = store.data.users.find((u) => u.nickname.toLowerCase() === nickname.toLowerCase() && !u.isBot);
    const user = existing ?? game.createUser({ nickname });
    const token = game.createSession(user.id);
    return { token, me: game.snapshot(user.id).me };
  });

  router.add('POST', '/api/v1/auth/logout', (ctx) => {
    if (ctx.token) game.revokeSession(ctx.token);
    return { ok: true };
  });

  // --- профиль и состояние

  router.add('GET', '/api/v1/me', (ctx) => game.snapshot(requireUser(ctx).id).me);
  router.add('GET', '/api/v1/state', (ctx) => game.snapshot(requireUser(ctx).id));
  router.add('GET', '/api/v1/matches/history', (ctx) => ({ matches: game.history(requireUser(ctx).id) }));
  router.add('GET', '/api/v1/matches/current', (ctx) => {
    const user = requireUser(ctx);
    return { match: game.currentMatch(user.id) ? game.snapshot(user.id).match : null };
  });
  router.add('GET', '/api/v1/players', (ctx) => ({ players: game.directory(requireUser(ctx).id) }));

  // --- SSE

  router.add('GET', '/api/v1/events', (ctx) => {
    const user = requireUser(ctx);
    const res = ctx.res;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    if (!clients.has(user.id)) clients.set(user.id, new Set());
    clients.get(user.id)!.add(res);
    writeSnapshot(res, user.id);
    const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
    ping.unref?.();
    ctx.req.on('close', () => {
      clearInterval(ping);
      clients.get(user.id)?.delete(res);
      if (!clients.get(user.id)?.size) clients.delete(user.id);
    });
    return undefined;
  });

  // --- матчмейкинг

  router.add('POST', '/api/v1/matchmaking/search', (ctx) => {
    const user = requireUser(ctx);
    const mode = ctx.body?.mode === '1v1' ? '1v1' : '5v5';
    const party = Array.isArray(ctx.body?.party) ? ctx.body.party.map((x: unknown) => String(x)) : [];
    game.enqueue(user.id, mode, party);
    return game.snapshot(user.id);
  });

  router.add('DELETE', '/api/v1/matchmaking/search', (ctx) => {
    const user = requireUser(ctx);
    game.dequeue(user.id);
    return { ok: true };
  });

  // --- матч

  router.add('POST', '/api/v1/matches/:id/accept', (ctx) => {
    const user = requireUser(ctx);
    game.accept(ctx.params.id, user.id);
    return game.snapshot(user.id);
  });

  router.add('POST', '/api/v1/matches/:id/decline', (ctx) => {
    const user = requireUser(ctx);
    game.decline(ctx.params.id, user.id);
    return game.snapshot(user.id);
  });

  router.add('POST', '/api/v1/matches/:id/ban', (ctx) => {
    const user = requireUser(ctx);
    game.banMap(ctx.params.id, user.id, String(ctx.body?.map ?? ''));
    return game.snapshot(user.id);
  });

  router.add('POST', '/api/v1/matches/:id/room', (ctx) => {
    const user = requireUser(ctx);
    game.publishRoom(ctx.params.id, user.id, String(ctx.body?.code ?? ''));
    return game.snapshot(user.id);
  });

  router.add('POST', '/api/v1/matches/:id/result', (ctx) => {
    const user = requireUser(ctx);
    game.submitResult(ctx.params.id, user.id, {
      won: Boolean(ctx.body?.won),
      ourScore: Number(ctx.body?.ourScore),
      theirScore: Number(ctx.body?.theirScore),
      uploadId: ctx.body?.uploadId ? String(ctx.body.uploadId) : null,
    });
    return game.snapshot(user.id);
  });

  router.add('POST', '/api/v1/matches/:id/confirm', (ctx) => {
    const user = requireUser(ctx);
    game.confirmOpponent(ctx.params.id, user.id);
    return game.snapshot(user.id);
  });

  router.add('POST', '/api/v1/matches/:id/dispute', (ctx) => {
    const user = requireUser(ctx);
    game.dispute(ctx.params.id, user.id, ctx.body?.uploadId ? String(ctx.body.uploadId) : null);
    return game.snapshot(user.id);
  });

  router.add('POST', '/api/v1/matches/:id/leave', (ctx) => {
    const user = requireUser(ctx);
    game.leaveMatch(ctx.params.id, user.id);
    return game.snapshot(user.id);
  });

  router.add('POST', '/api/v1/matches/:id/chat', (ctx) => {
    const user = requireUser(ctx);
    const channel = ctx.body?.channel === 'ct' || ctx.body?.channel === 't' ? ctx.body.channel : 'all';
    game.sendChat(ctx.params.id, user.id, channel, String(ctx.body?.text ?? ''));
    return game.snapshot(user.id);
  });

  // --- друзья

  router.add('GET', '/api/v1/friends', (ctx) => {
    const user = requireUser(ctx);
    return { friends: game.social.friends(user.id), requests: game.social.requests(user.id) };
  });

  router.add('GET', '/api/v1/friends/search', (ctx) => {
    const user = requireUser(ctx);
    return { players: game.social.search(user.id, ctx.query.get('q') ?? '') };
  });

  router.add('POST', '/api/v1/friends/requests', (ctx) => {
    const user = requireUser(ctx);
    const targetId = String(ctx.body?.toUserId ?? '');
    if (!targetId) throw badRequest('NO_TARGET', 'Не указан игрок.');
    const request = game.social.sendRequest(user.id, targetId);
    return { request };
  });

  router.add('POST', '/api/v1/friends/requests/:id/accept', (ctx) => {
    const user = requireUser(ctx);
    return { request: game.social.accept(user.id, ctx.params.id) };
  });

  router.add('POST', '/api/v1/friends/requests/:id/decline', (ctx) => {
    const user = requireUser(ctx);
    return { request: game.social.decline(user.id, ctx.params.id) };
  });

  router.add('DELETE', '/api/v1/friends/:id', (ctx) => {
    const user = requireUser(ctx);
    game.social.removeFriend(user.id, ctx.params.id);
    return { ok: true };
  });

  // --- личные сообщения

  router.add('GET', '/api/v1/dm', (ctx) => {
    const user = requireUser(ctx);
    return { conversations: game.social.conversations(user.id), unread: game.social.unreadTotal(user.id) };
  });

  router.add('GET', '/api/v1/dm/:userId', (ctx) => {
    const user = requireUser(ctx);
    return { messages: game.social.conversation(user.id, ctx.params.userId, { markRead: true }) };
  });

  router.add('POST', '/api/v1/dm/:userId', (ctx) => {
    const user = requireUser(ctx);
    const message = game.social.sendMessage(user.id, ctx.params.userId, String(ctx.body?.text ?? ''));
    game.sendMessage(ctx.params.userId, 'dm', {
      text: `💬 ${user.nickname}: ${message.text.slice(0, 120)}`,
      buttons: [[{ text: 'Ответить в CLUTCH.GG', action: 'open' }]],
    });
    return { message };
  });

  // --- карма

  router.add('GET', '/api/v1/karma/:userId', (ctx) => ({ karma: game.karma.summary(ctx.params.userId) }));

  router.add('GET', '/api/v1/karma/pending/:matchId', (ctx) => {
    const user = requireUser(ctx);
    const match = game.matchOrThrow(ctx.params.matchId);
    return {
      pending: game.karma.pendingTargets(match, user.id).map((u) => ({ id: u.id, nickname: u.nickname })),
    };
  });

  router.add('POST', '/api/v1/karma', (ctx) => {
    const user = requireUser(ctx);
    const match = game.matchOrThrow(String(ctx.body?.matchId ?? ''));
    const result = game.karma.rate({
      match,
      raterId: user.id,
      targetId: String(ctx.body?.targetId ?? ''),
      value: Number(ctx.body?.value),
    });
    return result;
  });

  // --- загрузка скриншотов

  router.add('POST', '/api/v1/uploads', async (ctx) => {
    const user = requireUser(ctx);
    const { fields, files } = await readMultipart(ctx.req, 11 * 1024 * 1024);
    const file = files[0];
    if (!file) throw badRequest('NO_FILE', 'Файл не передан.');
    const kind: UploadKind = ['RESULT', 'DISPUTE', 'AVATAR'].includes(fields.kind)
      ? (fields.kind as UploadKind)
      : 'RESULT';
    const upload = await game.uploads.save({
      userId: user.id,
      matchId: fields.matchId ?? null,
      kind,
      declaredMime: file.mime,
      filename: file.filename,
      bytes: file.bytes,
    });
    game.audit({
      actorId: user.id,
      action: 'uploads.create',
      targetType: 'upload',
      targetId: upload.id,
      meta: { kind, size: upload.size },
    });
    return {
      upload: {
        id: upload.id,
        mime: upload.mime,
        size: upload.size,
        sha256: upload.sha256,
        phash: upload.phash,
        url: `/api/v1/uploads/${upload.id}?token=${game.uploads.sign(upload.id)}`,
      },
    };
  });

  router.add('GET', '/api/v1/uploads/:id', (ctx) => {
    const upload = game.uploads.get(ctx.params.id);
    const token = ctx.query.get('token');
    let allowed = token ? game.uploads.verify(upload.id, token) : false;
    if (!allowed) {
      const user = sessionUser(ctx);
      const staff = !!user && STAFF_ROLES.includes(user.role);
      allowed = !!user && game.uploads.canView(upload, { id: user.id, staff });
    }
    if (!allowed) throw forbidden('UPLOAD_FORBIDDEN', 'Нет доступа к файлу.');
    const bytes = game.uploads.read(upload);
    ctx.res.writeHead(200, {
      'Content-Type': upload.mime,
      'Content-Length': bytes.length,
      'Cache-Control': 'private, max-age=60',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    });
    ctx.res.end(bytes);
    return undefined;
  });

  // --- турниры

  router.add('GET', '/api/v1/tournaments', (ctx) => {
    const mode = ctx.query.get('mode');
    const tournaments = game.tournaments.list({
      mode: mode === '5v5' || mode === '1v1' ? mode : undefined,
      status: ctx.query.get('status') ?? undefined,
    });
    return {
      tournaments: tournaments.map((t) => ({
        ...t,
        registered: game.tournaments.entries(t.id).length,
      })),
    };
  });

  router.add('GET', '/api/v1/tournaments/:id', (ctx) => {
    const tournament = game.tournaments.get(ctx.params.id);
    const user = sessionUser(ctx);
    return {
      tournament: { ...tournament, registered: game.tournaments.entries(tournament.id).length },
      entries: game.tournaments.entries(tournament.id),
      matches: game.tournaments.matches(tournament.id),
      standings: game.tournaments.standings(tournament.id),
      prizes: game.tournaments.prizeSplit(tournament.prizeAmount),
      myEntry: user ? game.tournaments.entryOf(tournament.id, user.id) ?? null : null,
    };
  });

  router.add('POST', '/api/v1/tournaments/:id/register', (ctx) => {
    const user = requireUser(ctx);
    return { entry: game.tournaments.register(user.id, ctx.params.id) };
  });

  router.add('DELETE', '/api/v1/tournaments/:id/register', (ctx) => {
    const user = requireUser(ctx);
    game.tournaments.unregister(user.id, ctx.params.id);
    return { ok: true };
  });

  // --- админ-панель

  router.add('GET', '/api/v1/admin/stats', (ctx) => {
    requireStaff(ctx);
    return game.adminStats();
  });

  router.add('GET', '/api/v1/admin/users', (ctx) => {
    requireStaff(ctx);
    return { users: game.adminUsers(ctx.query.get('q') ?? '') };
  });

  router.add('POST', '/api/v1/admin/users/:id/elo', (ctx) => {
    const actor = staffActorId(ctx);
    const mode = ctx.body?.mode === '1v1' ? '1v1' : '5v5';
    const value = Number(ctx.body?.value);
    if (!Number.isFinite(value)) throw badRequest('BAD_VALUE', 'Не передано значение ELO.');
    const updated = game.setElo(ctx.params.id, mode, value);
    game.audit({
      actorId: actor,
      action: 'players.elo.adjust',
      targetType: 'user',
      targetId: ctx.params.id,
      reason: String(ctx.body?.reason ?? ''),
      meta: { mode, value },
    });
    return { me: game.snapshot(updated.id).me };
  });

  router.add('POST', '/api/v1/admin/users/:id/sanction', (ctx) => {
    const actor = staffActorId(ctx);
    const level = String(ctx.body?.level ?? 'L1_WARNING');
    const hours = Number(ctx.body?.hours ?? 0);
    const sanction = game.issueSanction(actor, {
      userId: ctx.params.id,
      level: level as never,
      reason: String(ctx.body?.reason ?? ''),
      durationMs: Number.isFinite(hours) && hours > 0 ? hours * 3_600_000 : null,
    });
    return { sanction };
  });

  router.add('POST', '/api/v1/admin/sanctions/:id/lift', (ctx) => {
    const actor = staffActorId(ctx);
    return { sanction: game.liftSanction(actor, ctx.params.id, String(ctx.body?.reason ?? '')) };
  });

  router.add('POST', '/api/v1/admin/users/:id/role', (ctx) => {
    const actor = staffActorId(ctx);
    const role = String(ctx.body?.role ?? 'PLAYER') as Role;
    return { user: { id: game.setRole(actor, ctx.params.id, role).id, role } };
  });

  router.add('GET', '/api/v1/admin/matches', (ctx) => {
    requireStaff(ctx);
    return {
      matches: game.adminMatches().map((m) => ({
        id: m.id,
        mode: m.mode,
        phase: m.phase,
        createdAt: m.createdAt,
        pickedMap: m.pickedMap,
        roomCode: m.roomCode,
        adminNote: m.adminNote,
        cancelReason: m.cancelReason,
        bans: m.bans,
        players: m.players.map((p) => ({ userId: p.userId, nickname: p.nickname, side: p.side, elo: p.elo })),
        submissions: m.submissions.map((s) => ({
          nickname: m.players.find((p) => p.userId === s.userId)?.nickname ?? '?',
          ctScore: s.ctScore,
          tScore: s.tScore,
          uploadId: s.uploadId,
        })),
      })),
    };
  });

  router.add('POST', '/api/v1/admin/matches/:id/resolve', (ctx) => {
    const actor = staffActorId(ctx);
    const match = game.adminResolve(
      ctx.params.id,
      Number(ctx.body?.ctScore),
      Number(ctx.body?.tScore),
      String(ctx.body?.reason ?? ''),
    );
    game.audit({
      actorId: actor,
      action: 'matches.result.reverse',
      targetType: 'match',
      targetId: match.id,
      reason: String(ctx.body?.reason ?? ''),
    });
    return { ok: true };
  });

  router.add('POST', '/api/v1/admin/matches/:id/cancel', (ctx) => {
    const actor = staffActorId(ctx);
    const match = game.adminCancel(ctx.params.id, String(ctx.body?.reason ?? 'Решение администратора.'));
    game.audit({ actorId: actor, action: 'matches.cancel', targetType: 'match', targetId: match.id });
    return { ok: true };
  });

  router.add('GET', '/api/v1/admin/tournaments', (ctx) => {
    requireStaff(ctx);
    return {
      tournaments: game.tournaments.list().map((t) => ({
        ...t,
        registered: game.tournaments.entries(t.id).length,
      })),
    };
  });

  router.add('POST', '/api/v1/admin/tournaments', (ctx) => {
    const actor = staffActorId(ctx);
    const user = game.userById(actor)!;
    const tournament = game.tournaments.create(user, {
      title: String(ctx.body?.title ?? ''),
      mode: ctx.body?.mode === '1v1' ? '1v1' : '5v5',
      capacity: Number(ctx.body?.capacity ?? 8),
      prizeAmount: Number(ctx.body?.prizeAmount ?? 0),
      prizeType: (ctx.body?.prizeType ?? 'NONE') as never,
      prizeText: String(ctx.body?.prizeText ?? ''),
      startsAt: Number(ctx.body?.startsAt ?? now() + 24 * 3_600_000),
      publish: ctx.body?.publish !== false,
    });
    return { tournament };
  });

  router.add('POST', '/api/v1/admin/tournaments/:id/publish', (ctx) => {
    const actor = staffActorId(ctx);
    return { tournament: game.tournaments.publish(game.userById(actor)!, ctx.params.id) };
  });

  router.add('POST', '/api/v1/admin/tournaments/:id/cancel', (ctx) => {
    const actor = staffActorId(ctx);
    const user = game.userById(actor)!;
    return {
      tournament: game.tournaments.cancel(user, ctx.params.id, String(ctx.body?.reason ?? 'Без причины')),
    };
  });

  router.add('POST', '/api/v1/admin/tournaments/:id/close-registration', (ctx) => {
    const actor = staffActorId(ctx);
    const user = game.userById(actor)!;
    return {
      tournament: game.tournaments.closeRegistration(user, ctx.params.id, {
        shrink: ctx.body?.shrink !== false,
      }),
    };
  });

  router.add('POST', '/api/v1/admin/tournaments/:id/finish', (ctx) => {
    const actor = staffActorId(ctx);
    const user = game.userById(actor)!;
    return { tournament: game.tournaments.finish(user, ctx.params.id) };
  });

  router.add('POST', '/api/v1/admin/tournaments/:id/matches/:matchId/result', (ctx) => {
    const actor = staffActorId(ctx);
    const user = game.userById(actor)!;
    return {
      match: game.tournaments.reportResult(user, ctx.params.matchId, {
        scoreA: Number(ctx.body?.scoreA),
        scoreB: Number(ctx.body?.scoreB),
        noShow: Boolean(ctx.body?.noShow),
      }),
    };
  });

  router.add('GET', '/api/v1/admin/audit', (ctx) => {
    requireStaff(ctx);
    const limit = Math.min(200, Number(ctx.query.get('limit') ?? 50));
    return { entries: store.data.auditLog.slice(0, limit) };
  });

  router.add('GET', '/api/v1/admin/uploads', (ctx) => {
    requireStaff(ctx);
    return {
      uploads: store.data.uploads
        .slice(-100)
        .reverse()
        .map((u) => ({
          id: u.id,
          userId: u.userId,
          matchId: u.matchId,
          kind: u.kind,
          size: u.size,
          mime: u.mime,
          sha256: u.sha256,
          phash: u.phash,
          createdAt: u.createdAt,
          deletedAt: u.deletedAt,
          url: `/api/v1/uploads/${u.id}?token=${game.uploads.sign(u.id)}`,
        })),
    };
  });

  // --- dev

  router.add('GET', '/api/v1/dev/outbox', (ctx) => {
    requireDev();
    const userId = ctx.query.get('userId');
    const limit = Math.min(100, Number(ctx.query.get('limit') ?? 30));
    const messages = [...store.data.outbox]
      .filter((m) => (userId ? m.userId === userId : true))
      .slice(-limit)
      .reverse();
    return { messages };
  });

  router.add('POST', '/api/v1/dev/bot/press', (ctx) => {
    requireDev();
    const messageId = String(ctx.body?.messageId ?? '');
    const index = Number(ctx.body?.index ?? 0);
    if (!messageId) throw badRequest('NO_MESSAGE', 'Не передан messageId.');
    game.pressMessageButton(messageId, index);
    return { ok: true };
  });

  router.add('POST', '/api/v1/dev/bot/text', (ctx) => {
    requireDev();
    const telegramId = String(ctx.body?.telegramId ?? '');
    const text = String(ctx.body?.text ?? '');
    if (!telegramId || !text) throw badRequest('BAD_REQUEST', 'Нужны telegramId и text.');
    game.handleBotText(telegramId, text);
    return { ok: true };
  });

  router.add('POST', '/api/v1/dev/elo', (ctx) => {
    requireDev();
    const user = requireUser(ctx);
    const mode = ctx.body?.mode === '1v1' ? '1v1' : '5v5';
    const value = Number(ctx.body?.value);
    if (!Number.isFinite(value)) throw badRequest('BAD_VALUE', 'Не передано значение ELO.');
    return { me: game.snapshot(game.setElo(user.id, mode, value).id).me };
  });

  router.add('POST', '/api/v1/dev/role', (ctx) => {
    requireDev();
    const user = requireUser(ctx);
    const role = String(ctx.body?.role ?? 'PLAYER') as Role;
    return { me: game.snapshot(game.setRole(user.id, user.id, role).id).me };
  });

  router.add('POST', '/api/v1/dev/demo/search', (ctx) => {
    requireDev();
    const user = requireUser(ctx);
    const mode = ctx.body?.mode === '1v1' ? '1v1' : '5v5';
    const bots = Number.isFinite(Number(ctx.body?.bots)) ? Number(ctx.body.bots) : mode === '5v5' ? 9 : 1;
    game.demoQueue(user.id, mode, bots);
    return game.snapshot(user.id);
  });

  router.add('POST', '/api/v1/dev/reset', () => {
    requireDev();
    store.data.queue = [];
    store.data.matches = [];
    store.data.outbox = [];
    for (const user of store.data.users) user.cooldownUntil = 0;
    broadcast();
    store.touch();
    return { ok: true };
  });

  // -------------------------------------------------------------- сервер

  const server = http.createServer(async (req, res) => {
    const requestId = newId('req');
    const origin = req.headers.origin;
    if (origin && devMode) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Key, Idempotency-Key');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      const matched = router.match(req.method ?? 'GET', url.pathname);
      if (!matched) {
        json(res, 404, errorBody(404, 'ROUTE_NOT_FOUND', 'Маршрут не найден.', requestId));
        return;
      }
      const isMultipart = String(req.headers['content-type'] ?? '').startsWith('multipart/form-data');
      const body = isMultipart ? null : await readJson(req);
      const ctx: Ctx = {
        req,
        res,
        url,
        params: matched.params,
        query: url.searchParams,
        body,
        ip: clientIp(req),
        token: extractToken(req, url),
      };
      const result = await matched.handler(ctx);
      if (res.headersSent) return;
      json(res, 200, result ?? { ok: true });
    } catch (error) {
      if (res.headersSent) return;
      if (error instanceof GameError) {
        json(res, error.status, errorBody(error.status, error.code, error.message, requestId));
        return;
      }
      if (error instanceof Error && error.message === 'BAD_JSON') {
        json(res, 400, errorBody(400, 'BAD_JSON', 'Некорректный JSON.', requestId));
        return;
      }
      if (error instanceof Error && (error.message === 'PAYLOAD_TOO_LARGE' || error.message === 'BAD_MULTIPART')) {
        json(res, 400, errorBody(400, 'BAD_UPLOAD', 'Некорректный запрос загрузки.', requestId));
        return;
      }
      console.error(`[${requestId}]`, error);
      json(res, 500, errorBody(500, 'INTERNAL_ERROR', 'Внутренняя ошибка сервера.', requestId));
    }
  });

  let running = true;
  if (botToken) void startPolling(botToken, game, () => running);

  return {
    server,
    game,
    store,
    config,
    listen: async (port: number) => {
      await store.init();
      game.karma.recomputeAll();
      return new Promise<number>((resolve) => {
        server.listen(port, () => {
          const address = server.address();
          resolve(typeof address === 'object' && address ? address.port : port);
        });
      });
    },
    close: () =>
      new Promise<void>((resolve) => {
        running = false;
        if (timer) clearInterval(timer);
        for (const sockets of clients.values()) for (const res of sockets) res.end();
        void store.close().finally(() => server.close(() => resolve()));
      }),
    tick: () => game.tick(),
  };
}

async function startPolling(botToken: string, game: Game, isRunning: () => boolean): Promise<void> {
  let offset = 0;
  while (isRunning()) {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${botToken}/getUpdates?timeout=25&offset=${offset}`,
      );
      const payload = (await res.json()) as {
        ok: boolean;
        result?: Array<{
          update_id: number;
          message?: { text?: string; from?: { id: number } };
          callback_query?: { data?: string; from?: { id: number } };
        }>;
      };
      for (const update of payload.result ?? []) {
        offset = update.update_id + 1;
        if (update.message?.text && update.message.from) {
          game.handleBotText(String(update.message.from.id), update.message.text);
        }
        if (update.callback_query?.data) {
          const parsed = parseCallbackData(update.callback_query.data);
          if (parsed) game.pressMessageButton(parsed.messageId, parsed.index);
        }
      }
    } catch {
      await sleep(3000);
    }
  }
}
