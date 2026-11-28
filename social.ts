import { badRequest, conflict, forbidden, notFound } from '../errors';
import type { DirectMessage, FriendRequest, Friendship, User } from '../types';
import type { ServiceCtx } from './ctx';
import { socialAllowed } from './sanctions';

export const MAX_FRIENDS = 50;
/** ТЗ п. 11: хранение переписки 12 месяцев. */
export const DM_RETENTION_MS = 12 * 30 * 24 * 60 * 60_000;
export const MAX_DM_LENGTH = 1000;
export const MAX_DM_PER_MINUTE = 30;

export type Relationship = 'SELF' | 'FRIEND' | 'INCOMING' | 'OUTGOING' | 'NONE';

const LINK_RE = /(https?:\/\/|www\.|t\.me\/|tg:\/\/)/i;

export interface FriendView {
  id: string;
  nickname: string;
  elo5: number;
  elo1: number;
  level5: string;
  level1: string;
  online: boolean;
  karma: number;
  karmaCategory: string;
}

export interface ConversationView {
  friendId: string;
  nickname: string;
  online: boolean;
  lastMessage: string;
  lastAt: number;
  unread: number;
}

export interface MessageView {
  id: string;
  fromUserId: string;
  toUserId: string;
  text: string;
  createdAt: number;
  readAt: number | null;
  mine: boolean;
}

export class SocialService {
  constructor(private readonly ctx: ServiceCtx) {}

  private get db() {
    return this.ctx.db;
  }

  user(userId: string): User {
    const user = this.db.users.find((u) => u.id === userId);
    if (!user) throw notFound('USER_NOT_FOUND', 'Игрок не найден.');
    return user;
  }

  private friendIds(userId: string): Set<string> {
    const ids = new Set<string>();
    for (const f of this.db.friendships) {
      if (f.aId === userId) ids.add(f.bId);
      if (f.bId === userId) ids.add(f.aId);
    }
    return ids;
  }

  areFriends(a: string, b: string): boolean {
    return this.db.friendships.some(
      (f) => (f.aId === a && f.bId === b) || (f.aId === b && f.bId === a),
    );
  }

  relationship(viewerId: string, otherId: string): Relationship {
    if (viewerId === otherId) return 'SELF';
    if (this.areFriends(viewerId, otherId)) return 'FRIEND';
    const pending = this.db.friendRequests.find(
      (r) =>
        r.status === 'PENDING' &&
        ((r.fromUserId === viewerId && r.toUserId === otherId) ||
          (r.fromUserId === otherId && r.toUserId === viewerId)),
    );
    if (!pending) return 'NONE';
    return pending.fromUserId === viewerId ? 'OUTGOING' : 'INCOMING';
  }

  private toFriendView(user: User): FriendView {
    const online = this.ctx.now() - user.lastSeenAt < 5 * 60_000;
    return {
      id: user.id,
      nickname: user.nickname,
      elo5: user.elo5,
      elo1: user.elo1,
      level5: '',
      level1: '',
      online: user.isBot ? true : online,
      karma: user.karma.value,
      karmaCategory: user.karma.category,
    };
  }

  friends(userId: string): FriendView[] {
    const ids = this.friendIds(userId);
    return [...ids]
      .map((id) => this.db.users.find((u) => u.id === id))
      .filter((u): u is User => !!u)
      .map((u) => this.toFriendView(u))
      .sort((a, b) => Number(b.online) - Number(a.online) || a.nickname.localeCompare(b.nickname));
  }

  requests(userId: string): { incoming: (FriendRequest & { nickname: string })[]; outgoing: (FriendRequest & { nickname: string })[] } {
    const decorate = (r: FriendRequest) => ({
      ...r,
      nickname:
        this.db.users.find((u) => u.id === (r.fromUserId === userId ? r.toUserId : r.fromUserId))?.nickname ?? '?',
    });
    return {
      incoming: this.db.friendRequests.filter((r) => r.toUserId === userId && r.status === 'PENDING').map(decorate),
      outgoing: this.db.friendRequests.filter((r) => r.fromUserId === userId && r.status === 'PENDING').map(decorate),
    };
  }

  search(viewerId: string, query: string) {
    const q = query.trim().toLowerCase();
    const viewer = this.user(viewerId);
    return this.db.users
      .filter((u) => u.id !== viewerId)
      .filter((u) => !u.isBot || true)
      .filter((u) => (q ? u.nickname.toLowerCase().includes(q) : true))
      .slice(0, 20)
      .map((u) => ({
        id: u.id,
        nickname: u.nickname,
        elo5: u.elo5,
        elo1: u.elo1,
        karma: u.karma.value,
        karmaCategory: u.karma.category,
        relationship: this.relationship(viewerId, u.id),
        online: this.ctx.now() - u.lastSeenAt < 5 * 60_000 || u.isBot,
      }))
      .filter((u) => u.id !== viewer.id);
  }

  sendRequest(fromId: string, toId: string): FriendRequest {
    const from = this.user(fromId);
    const to = this.user(toId);
    if (fromId === toId) throw badRequest('SELF_REQUEST', 'Нельзя добавить себя в друзья.');
    if (!socialAllowed(from, this.db.sanctions, this.ctx.now())) {
      throw forbidden('SOCIAL_BLOCKED', 'Действие недоступно для текущего статуса аккаунта.');
    }
    if (this.areFriends(fromId, toId)) throw conflict('ALREADY_FRIENDS', 'Вы уже друзья.');
    if (this.friendIds(fromId).size >= MAX_FRIENDS) throw conflict('FRIEND_LIMIT', `Максимум ${MAX_FRIENDS} друзей.`);
    if (this.friendIds(toId).size >= MAX_FRIENDS) throw conflict('TARGET_LIMIT', `У ${to.nickname} уже ${MAX_FRIENDS} друзей.`);

    const reverse = this.db.friendRequests.find(
      (r) => r.fromUserId === toId && r.toUserId === fromId && r.status === 'PENDING',
    );
    if (reverse) return this.accept(fromId, reverse.id);

    const existing = this.db.friendRequests.find(
      (r) => r.fromUserId === fromId && r.toUserId === toId && r.status === 'PENDING',
    );
    if (existing) return existing;

    const request: FriendRequest = {
      id: `fr_${Math.random().toString(16).slice(2, 10)}`,
      fromUserId: fromId,
      toUserId: toId,
      status: 'PENDING',
      createdAt: this.ctx.now(),
      decidedAt: null,
    };
    this.db.friendRequests.push(request);
    this.ctx.notify(toId, 'friend_request', {
      text: `👥 ${from.nickname} хочет добавить вас в друзья.`,
      buttons: [
        [
          { text: '✅ Принять', action: `friend:accept:${request.id}` },
          { text: '❌ Отклонить', action: `friend:decline:${request.id}` },
        ],
      ],
    });
    this.ctx.changed();
    return request;
  }

  accept(userId: string, requestId: string): FriendRequest {
    const request = this.db.friendRequests.find((r) => r.id === requestId);
    if (!request) throw notFound('REQUEST_NOT_FOUND', 'Заявка не найдена.');
    if (request.toUserId !== userId) throw forbidden('NOT_YOUR_REQUEST', 'Заявка адресована другому игроку.');
    if (request.status !== 'PENDING') throw conflict('REQUEST_CLOSED', 'Заявка уже обработана.');
    if (this.friendIds(userId).size >= MAX_FRIENDS || this.friendIds(request.fromUserId).size >= MAX_FRIENDS) {
      throw conflict('FRIEND_LIMIT', `Максимум ${MAX_FRIENDS} друзей.`);
    }
    request.status = 'ACCEPTED';
    request.decidedAt = this.ctx.now();
    const [aId, bId] = [request.fromUserId, request.toUserId].sort();
    const friendship: Friendship = {
      id: `fd_${Math.random().toString(16).slice(2, 10)}`,
      aId,
      bId,
      createdAt: this.ctx.now(),
    };
    this.db.friendships.push(friendship);
    this.ctx.notify(request.fromUserId, 'friend_accepted', {
      text: `✅ ${this.user(userId).nickname} принял заявку в друзья.`,
    });
    this.ctx.changed();
    return request;
  }

  decline(userId: string, requestId: string): FriendRequest {
    const request = this.db.friendRequests.find((r) => r.id === requestId);
    if (!request) throw notFound('REQUEST_NOT_FOUND', 'Заявка не найдена.');
    if (request.toUserId !== userId && request.fromUserId !== userId) {
      throw forbidden('NOT_YOUR_REQUEST', 'Заявка вам не принадлежит.');
    }
    if (request.status !== 'PENDING') throw conflict('REQUEST_CLOSED', 'Заявка уже обработана.');
    request.status = 'DECLINED';
    request.decidedAt = this.ctx.now();
    this.ctx.changed();
    return request;
  }

  removeFriend(userId: string, otherId: string): void {
    const before = this.db.friendships.length;
    this.db.friendships = this.db.friendships.filter(
      (f) => !((f.aId === userId && f.bId === otherId) || (f.aId === otherId && f.bId === userId)),
    );
    if (this.db.friendships.length === before) throw notFound('NOT_FRIENDS', 'Вы не друзья.');
    this.ctx.changed();
  }

  // ------------------------------------------------------------ сообщения

  private dialog(userId: string, otherId: string): DirectMessage[] {
    return this.db.directMessages.filter(
      (m) =>
        (m.fromUserId === userId && m.toUserId === otherId) ||
        (m.fromUserId === otherId && m.toUserId === userId),
    );
  }

  conversations(userId: string): ConversationView[] {
    const friendIds = this.friendIds(userId);
    return [...friendIds]
      .map((friendId) => {
        const messages = this.dialog(userId, friendId).sort((a, b) => a.createdAt - b.createdAt);
        const last = messages[messages.length - 1];
        const friend = this.db.users.find((u) => u.id === friendId);
        if (!friend) return null;
        return {
          friendId,
          nickname: friend.nickname,
          online: this.ctx.now() - friend.lastSeenAt < 5 * 60_000 || friend.isBot,
          lastMessage: last?.text ?? '',
          lastAt: last?.createdAt ?? 0,
          unread: messages.filter((m) => m.toUserId === userId && m.readAt === null).length,
        } satisfies ConversationView;
      })
      .filter((c): c is ConversationView => !!c)
      .sort((a, b) => b.lastAt - a.lastAt);
  }

  unreadTotal(userId: string): number {
    return this.db.directMessages.filter((m) => m.toUserId === userId && m.readAt === null).length;
  }

  conversation(userId: string, friendId: string, options: { markRead: boolean }): MessageView[] {
    if (!this.areFriends(userId, friendId)) throw forbidden('NOT_FRIENDS', 'Переписка доступна только с друзьями.');
    const now = this.ctx.now();
    let changed = false;
    const messages = this.dialog(userId, friendId).sort((a, b) => a.createdAt - b.createdAt);
    if (options.markRead) {
      for (const message of messages) {
        if (message.toUserId === userId && message.readAt === null) {
          message.readAt = now;
          changed = true;
        }
      }
    }
    if (changed) this.ctx.changed();
    return messages.slice(-200).map((m) => ({
      id: m.id,
      fromUserId: m.fromUserId,
      toUserId: m.toUserId,
      text: m.text,
      createdAt: m.createdAt,
      readAt: m.readAt,
      mine: m.fromUserId === userId,
    }));
  }

  sendMessage(fromId: string, toId: string, text: string): MessageView {
    const from = this.user(fromId);
    this.user(toId);
    if (!socialAllowed(from, this.db.sanctions, this.ctx.now())) {
      throw forbidden('SOCIAL_BLOCKED', 'Отправка сообщений недоступна для текущего статуса аккаунта.');
    }
    if (fromId === toId) throw badRequest('SELF_MESSAGE', 'Нельзя писать себе.');
    if (!this.areFriends(fromId, toId)) throw forbidden('NOT_FRIENDS', 'Личные сообщения доступны только между друзьями.');
    const clean = text.trim();
    if (!clean) throw badRequest('EMPTY_MESSAGE', 'Пустое сообщение.');
    if (clean.length > MAX_DM_LENGTH) throw badRequest('MESSAGE_TOO_LONG', `Максимум ${MAX_DM_LENGTH} символов.`);
    if (LINK_RE.test(clean)) {
      throw badRequest('TEXT_ONLY', 'Только текст: ссылки и вложения в личных сообщениях запрещены.');
    }
    const now = this.ctx.now();
    const recent = this.db.directMessages.filter((m) => m.fromUserId === fromId && now - m.createdAt < 60_000).length;
    if (recent >= MAX_DM_PER_MINUTE) throw conflict('DM_RATE_LIMIT', 'Слишком много сообщений, попробуйте позже.');

    const message: DirectMessage = {
      id: `dm_${Math.random().toString(16).slice(2, 10)}`,
      fromUserId: fromId,
      toUserId: toId,
      text: clean,
      createdAt: now,
      readAt: null,
    };
    this.db.directMessages.push(message);
    this.ctx.changed();
    return {
      id: message.id,
      fromUserId: fromId,
      toUserId: toId,
      text: clean,
      createdAt: now,
      readAt: null,
      mine: true,
    };
  }

  /** ТЗ п. 11: сообщения старше 12 месяцев удаляются фоновой задачей. */
  pruneMessages(): boolean {
    const now = this.ctx.now();
    const before = this.db.directMessages.length;
    this.db.directMessages = this.db.directMessages.filter((m) => now - m.createdAt < DM_RETENTION_MS);
    return this.db.directMessages.length !== before;
  }
}
