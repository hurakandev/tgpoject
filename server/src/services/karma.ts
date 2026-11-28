import { badRequest, conflict, notFound } from '../errors';
import type { KarmaRating, KarmaSummary, Match, User } from '../types';
import { karmaCategory } from '../types';
import type { ServiceCtx } from './ctx';

export const KARMA_WINDOW_MS = 90 * 24 * 60 * 60_000;
export const KARMA_MAX_RATINGS = 50;
export const KARMA_RERATE_MS = 7 * 24 * 60 * 60_000;
/** ТЗ п. 10.1: окно оценки — 24 часа с момента финализации. */
export const KARMA_RATE_WINDOW_MS = 24 * 60 * 60_000;
export const KARMA_LOW_MIN_RATERS = 5;
export const KARMA_LOW_MAX = 3.0;

/** Расчёт кармы по ТЗ п. 10.1: последние 50 оценок за 90 дней. */
export function computeKarma(ratings: KarmaRating[], userId: string, now: number): KarmaSummary {
  const relevant = ratings
    .filter((r) => r.targetId === userId && now - r.createdAt <= KARMA_WINDOW_MS)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, KARMA_MAX_RATINGS);
  if (!relevant.length) {
    return { value: 0, count: 0, uniqueRaters: 0, category: 'NEW', low: false };
  }
  const value = Math.round((relevant.reduce((sum, r) => sum + r.value, 0) / relevant.length) * 10) / 10;
  const uniqueRaters = new Set(relevant.map((r) => r.raterId)).size;
  return {
    value,
    count: relevant.length,
    uniqueRaters,
    category: karmaCategory(value, relevant.length, uniqueRaters),
    low: uniqueRaters >= KARMA_LOW_MIN_RATERS && value <= KARMA_LOW_MAX,
  };
}

export interface RateResult {
  applied: boolean;
  reason?: string;
  summary: KarmaSummary;
}

export class KarmaService {
  constructor(private readonly ctx: ServiceCtx) {}

  private ratings(): KarmaRating[] {
    return this.ctx.db.karmaRatings;
  }

  recompute(userId: string): KarmaSummary {
    const summary = computeKarma(this.ratings(), userId, this.ctx.now());
    const user = this.ctx.db.users.find((u) => u.id === userId);
    if (user) user.karma = summary;
    return summary;
  }

  recomputeAll(): void {
    for (const user of this.ctx.db.users) this.recompute(user.id);
  }

  /** Кого игрок ещё не оценил в завершённом матче. */
  pendingTargets(match: Match, userId: string): User[] {
    if (!match.outcome) return [];
    const rateable = match.players.filter((p) => p.userId !== userId);
    return rateable
      .filter((p) => !this.ratings().some((r) => r.matchId === match.id && r.raterId === userId && r.targetId === p.userId))
      .map((p) => this.ctx.db.users.find((u) => u.id === p.userId))
      .filter((u): u is User => !!u);
  }

  rate(params: { match: Match; raterId: string; targetId: string; value: number }): RateResult {
    const { match, raterId, targetId, value } = params;
    const now = this.ctx.now();
    if (!match.outcome) throw conflict('MATCH_NOT_FINISHED', 'Матч ещё не завершён.');
    if (raterId === targetId) throw badRequest('SELF_RATING', 'Нельзя оценивать себя.');
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      throw badRequest('BAD_VALUE', 'Оценка должна быть целым числом от 1 до 5.');
    }
    if (!match.players.some((p) => p.userId === raterId) || !match.players.some((p) => p.userId === targetId)) {
      throw badRequest('NOT_IN_MATCH', 'Оценивать можно только участников матча.');
    }
    if (now - match.outcome.at > KARMA_RATE_WINDOW_MS) {
      throw conflict('KARMA_WINDOW_CLOSED', 'Окно оценки (24 часа) закрыто.');
    }
    if (this.ratings().some((r) => r.matchId === match.id && r.raterId === raterId && r.targetId === targetId)) {
      throw conflict('ALREADY_RATED', 'Оценка этому игроку за матч уже поставлена.');
    }
    const recent = this.ratings().find(
      (r) => r.raterId === raterId && r.targetId === targetId && now - r.createdAt < KARMA_RERATE_MS,
    );
    if (recent) {
      return {
        applied: false,
        reason: 'Оценка этому игроку уже учитывалась менее 7 дней назад.',
        summary: this.recompute(targetId),
      };
    }
    const rating: KarmaRating = {
      id: `karma_${Math.random().toString(16).slice(2, 10)}`,
      matchId: match.id,
      raterId,
      targetId,
      value,
      createdAt: now,
    };
    this.ratings().push(rating);
    const summary = this.recompute(targetId);
    this.ctx.changed();
    return { applied: true, summary };
  }

  summary(userId: string): KarmaSummary {
    const user = this.ctx.db.users.find((u) => u.id === userId);
    if (user) return user.karma;
    return computeKarma(this.ratings(), userId, this.ctx.now());
  }

  /** Чистка оценок старше года — они всё равно не влияют на расчёт. */
  prune(): boolean {
    const now = this.ctx.now();
    const before = this.ctx.db.karmaRatings.length;
    this.ctx.db.karmaRatings = this.ctx.db.karmaRatings.filter((r) => now - r.createdAt < 365 * 24 * 60 * 60_000);
    return this.ctx.db.karmaRatings.length !== before;
  }

  assertUser(userId: string): User {
    const user = this.ctx.db.users.find((u) => u.id === userId);
    if (!user) throw notFound('USER_NOT_FOUND', 'Игрок не найден.');
    return user;
  }
}

export type { KarmaSummary };
