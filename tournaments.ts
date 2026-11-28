import { badRequest, conflict, forbidden, notFound } from '../errors';
import { GAME_FORMAT, type Mode } from '../../../shared/rules';
import type { Tournament, TournamentEntry, TournamentMatch, User } from '../types';
import type { ServiceCtx } from './ctx';

/** ТЗ п. 12.1: первый релиз — сетки на 4 и 8 участников (Round Robin). */
export const SUPPORTED_CAPACITIES = [4, 8] as const;
export const LATE_CAPACITIES = [16, 32] as const;
export const POINTS_WIN = 3;
export const FORFEIT_SCORE_SMALL = 5;
export const FORFEIT_SCORE_BIG = 9;

export interface StandingRow {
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

/** Круговая система (метод вращения): все пары, раунды идут параллельно. */
export function roundRobinSchedule(userIds: string[]): { round: number; pairs: [string, string][] }[] {
  const players = [...userIds];
  if (players.length % 2 !== 0) players.push('__BYE__');
  const rounds = players.length - 1;
  const half = players.length / 2;
  const schedule: { round: number; pairs: [string, string][] }[] = [];
  let order = [...players];
  for (let round = 1; round <= rounds; round++) {
    const pairs: [string, string][] = [];
    for (let i = 0; i < half; i++) {
      const a = order[i];
      const b = order[order.length - 1 - i];
      if (a !== '__BYE__' && b !== '__BYE__') pairs.push([a, b]);
    }
    schedule.push({ round, pairs });
    order = [order[0], order[order.length - 1], ...order.slice(1, order.length - 1)];
  }
  return schedule;
}

export class TournamentService {
  constructor(private readonly ctx: ServiceCtx) {}

  private get db() {
    return this.ctx.db;
  }

  list(filter: { mode?: Mode; status?: string } = {}): Tournament[] {
    return this.db.tournaments
      .filter((t) => (filter.mode ? t.mode === filter.mode : true))
      .filter((t) => (filter.status ? t.status === filter.status : true))
      .sort((a, b) => a.startsAt - b.startsAt || b.createdAt - a.createdAt);
  }

  get(id: string): Tournament {
    const tournament = this.db.tournaments.find((t) => t.id === id);
    if (!tournament) throw notFound('TOURNAMENT_NOT_FOUND', 'Турнир не найден.');
    return tournament;
  }

  entries(id: string): TournamentEntry[] {
    return this.db.tournamentEntries
      .filter((e) => e.tournamentId === id && e.status === 'CONFIRMED')
      .sort((a, b) => a.registeredAt - b.registeredAt);
  }

  matches(id: string): TournamentMatch[] {
    return this.db.tournamentMatches
      .filter((m) => m.tournamentId === id)
      .sort((a, b) => a.round - b.round || a.position - b.position);
  }

  entryOf(tournamentId: string, userId: string): TournamentEntry | undefined {
    return this.db.tournamentEntries.find((e) => e.tournamentId === tournamentId && e.userId === userId);
  }

  /** Создание турнира доступно только персоналу (проверяется в маршруте). */
  create(actor: User, input: {
    title: string;
    mode: Mode;
    capacity: number;
    prizeAmount: number;
    prizeType: Tournament['prizeType'];
    prizeText: string;
    startsAt: number;
    publish: boolean;
  }): Tournament {
    const title = input.title.trim();
    if (title.length < 3 || title.length > 80) throw badRequest('BAD_TITLE', 'Название: 3–80 символов.');
    if (![...SUPPORTED_CAPACITIES, ...LATE_CAPACITIES].includes(input.capacity as 4 | 8 | 16 | 32)) {
      throw badRequest('BAD_CAPACITY', 'Вместимость: 4, 8, 16 или 32.');
    }
    if (!Number.isFinite(input.prizeAmount) || input.prizeAmount < 0) {
      throw badRequest('BAD_PRIZE', 'Призовой фонд должен быть неотрицательным числом.');
    }
    if (input.startsAt < this.ctx.now() - 60_000) throw badRequest('BAD_DATE', 'Дата старта в прошлом.');
    const tournament: Tournament = {
      id: `tr_${Math.random().toString(16).slice(2, 10)}`,
      title,
      mode: input.mode,
      format: 'ROUND_ROBIN',
      capacity: input.capacity as 4 | 8 | 16 | 32,
      prizeAmount: Math.round(input.prizeAmount),
      prizeType: input.prizeType,
      prizeText: input.prizeText.slice(0, 200),
      status: input.publish ? 'REGISTRATION OPEN' : 'DRAFT',
      startsAt: input.startsAt,
      createdBy: actor.id,
      createdAt: this.ctx.now(),
      finishedAt: null,
    };
    this.db.tournaments.push(tournament);
    this.ctx.audit({
      actorId: actor.id,
      action: 'tournament.create',
      targetType: 'tournament',
      targetId: tournament.id,
      meta: { title, mode: input.mode, capacity: input.capacity },
    });
    this.ctx.changed();
    return tournament;
  }

  publish(actor: User, id: string): Tournament {
    const tournament = this.get(id);
    if (tournament.status !== 'DRAFT') throw conflict('BAD_STATUS', 'Опубликовать можно только черновик.');
    tournament.status = 'REGISTRATION OPEN';
    this.ctx.audit({ actorId: actor.id, action: 'tournament.publish', targetType: 'tournament', targetId: id });
    this.ctx.changed();
    return tournament;
  }

  cancel(actor: User, id: string, reason: string): Tournament {
    const tournament = this.get(id);
    if (tournament.status === 'COMPLETED') throw conflict('BAD_STATUS', 'Завершённый турнир отменить нельзя.');
    tournament.status = 'CANCELLED';
    this.ctx.audit({
      actorId: actor.id,
      action: 'tournament.cancel',
      targetType: 'tournament',
      targetId: id,
      reason,
    });
    for (const entry of this.entries(id)) {
      this.ctx.notify(entry.userId, 'tournament', { text: `⚠️ Турнир «${tournament.title}» отменён: ${reason}` });
    }
    this.ctx.changed();
    return tournament;
  }

  register(userId: string, id: string): TournamentEntry {
    const tournament = this.get(id);
    if (tournament.status !== 'REGISTRATION OPEN') throw conflict('BAD_STATUS', 'Регистрация закрыта.');
    if (this.entryOf(id, userId)) throw conflict('ALREADY_REGISTERED', 'Вы уже зарегистрированы.');
    const confirmed = this.entries(id).length;
    if (confirmed >= tournament.capacity) throw conflict('TOURNAMENT_FULL', 'Мест нет.');
    const user = this.db.users.find((u) => u.id === userId);
    if (!user) throw notFound('USER_NOT_FOUND', 'Игрок не найден.');
    const entry: TournamentEntry = {
      id: `te_${Math.random().toString(16).slice(2, 10)}`,
      tournamentId: id,
      userId,
      nickname: user.nickname,
      status: 'CONFIRMED',
      registeredAt: this.ctx.now(),
      place: null,
    };
    this.db.tournamentEntries.push(entry);
    this.ctx.changed();
    return entry;
  }

  unregister(userId: string, id: string): void {
    const tournament = this.get(id);
    if (tournament.status !== 'REGISTRATION OPEN') throw conflict('BAD_STATUS', 'Отмена регистрации недоступна.');
    const before = this.db.tournamentEntries.length;
    this.db.tournamentEntries = this.db.tournamentEntries.filter(
      (e) => !(e.tournamentId === id && e.userId === userId),
    );
    if (this.db.tournamentEntries.length === before) throw notFound('NOT_REGISTERED', 'Вы не зарегистрированы.');
    this.ctx.changed();
  }

  /**
   * ТЗ п. 12.4: при неполном наборе STAFF уменьшает сетку до ближайшего валидного размера
   * (отбор по registered_at ASC) либо отменяет турнир.
   */
  closeRegistration(actor: User, id: string, options: { shrink: boolean }): Tournament {
    const tournament = this.get(id);
    if (tournament.status !== 'REGISTRATION OPEN') throw conflict('BAD_STATUS', 'Регистрация уже закрыта.');
    const entries = this.entries(id);
    const capacity = tournament.capacity;
    if (entries.length < 4) throw conflict('NOT_ENOUGH_PLAYERS', 'Для сетки нужно минимум 4 участника.');
    if (entries.length < capacity) {
      if (!options.shrink) throw conflict('INCOMPLETE_ROSTER', 'Недобор участников: нужно решение по неполному набору.');
      const target = [...SUPPORTED_CAPACITIES].reverse().find((size) => size <= entries.length);
      if (!target) throw conflict('NOT_ENOUGH_PLAYERS', 'Для сетки нужно минимум 4 участника.');
      tournament.capacity = target;
      const keep = entries.slice(0, target);
      const keepIds = new Set(keep.map((e) => e.userId));
      for (const entry of this.db.tournamentEntries.filter((e) => e.tournamentId === id)) {
        if (!keepIds.has(entry.userId)) {
          this.db.tournamentEntries = this.db.tournamentEntries.filter((e) => e.id !== entry.id);
          this.ctx.notify(entry.userId, 'tournament', {
            text: `Турнир «${tournament.title}»: состав сокращён до ${target} участников, вы не попали в сетку.`,
          });
        }
      }
    }
    if (!SUPPORTED_CAPACITIES.includes(tournament.capacity as 4 | 8)) {
      throw conflict('FORMAT_NOT_READY', 'Сетки на 16/32 участника включим на этапе масштабирования.');
    }
    const confirmed = this.entries(id);
    const schedule = roundRobinSchedule(confirmed.map((e) => e.userId));
    this.db.tournamentMatches = this.db.tournamentMatches.filter((m) => m.tournamentId !== id);
    for (const round of schedule) {
      round.pairs.forEach(([a, b], index) => {
        this.db.tournamentMatches.push({
          id: `tm_${Math.random().toString(16).slice(2, 10)}`,
          tournamentId: id,
          round: round.round,
          position: index,
          aUserId: a,
          bUserId: b,
          scoreA: null,
          scoreB: null,
          status: 'SCHEDULED',
          reportedBy: null,
          reportedAt: null,
        });
      });
    }
    tournament.status = 'IN PROGRESS';
    this.ctx.audit({
      actorId: actor.id,
      action: 'tournament.close_registration',
      targetType: 'tournament',
      targetId: id,
      meta: { capacity: tournament.capacity, rounds: schedule.length },
    });
    for (const entry of confirmed) {
      this.ctx.notify(entry.userId, 'tournament', {
        text: `🏆 Турнир «${tournament.title}»: сетка собрана, раунды идут параллельно. Соперники появятся в матчах раунда.`,
      });
    }
    this.ctx.changed();
    return tournament;
  }

  /** Техническая победа по ТЗ п. 12.3: 3 очка и условный счёт 9:0 (5v5) или 5:0 (1v1). */
  reportResult(actor: User, matchId: string, input: { scoreA: number; scoreB: number; noShow?: boolean }): TournamentMatch {
    const match = this.db.tournamentMatches.find((m) => m.id === matchId);
    if (!match) throw notFound('MATCH_NOT_FOUND', 'Матч турнира не найден.');
    const tournament = this.get(match.tournamentId);
    if (tournament.status !== 'IN PROGRESS') throw conflict('BAD_STATUS', 'Турнир не идёт.');
    const small = GAME_FORMAT[tournament.mode].target === 9 ? FORFEIT_SCORE_BIG : FORFEIT_SCORE_SMALL;
    let { scoreA, scoreB } = input;
    if (input.noShow) {
      scoreA = scoreA >= scoreB ? small : 0;
      scoreB = scoreA === small ? 0 : small;
    }
    const target = GAME_FORMAT[tournament.mode].target;
    if (scoreA === scoreB) throw badRequest('DRAW_FORBIDDEN', 'Ничьих нет: нужен овертайм.');
    if (scoreA < 0 || scoreB < 0) throw badRequest('BAD_SCORE', 'Отрицательный счёт.');
    if (Math.max(scoreA, scoreB) !== target && Math.abs(scoreA - scoreB) > 2) {
      throw badRequest('BAD_SCORE', `Матч идёт до ${target} побед.`);
    }
    match.scoreA = scoreA;
    match.scoreB = scoreB;
    match.status = input.noShow ? 'NO_SHOW' : 'COMPLETED';
    match.reportedBy = actor.id;
    match.reportedAt = this.ctx.now();
    this.ctx.audit({
      actorId: actor.id,
      action: 'tournament.report_result',
      targetType: 'tournament_match',
      targetId: matchId,
      meta: { scoreA, scoreB },
    });
    this.updatePlaces(tournament);
    this.ctx.changed();
    return match;
  }

  standings(tournamentId: string): StandingRow[] {
    const tournament = this.get(tournamentId);
    const entries = this.entries(tournamentId);
    const matches = this.matches(tournamentId).filter((m) => m.scoreA !== null && m.scoreB !== null);
    const rows = new Map<string, StandingRow>();
    for (const entry of entries) {
      rows.set(entry.userId, {
        userId: entry.userId,
        nickname: entry.nickname,
        place: 0,
        played: 0,
        wins: 0,
        losses: 0,
        points: 0,
        roundsWon: 0,
        roundsLost: 0,
        roundDiff: 0,
      });
    }
    for (const match of matches) {
      if (!match.aUserId || !match.bUserId) continue;
      const a = rows.get(match.aUserId);
      const b = rows.get(match.bUserId);
      if (!a || !b) continue;
      const scoreA = match.scoreA ?? 0;
      const scoreB = match.scoreB ?? 0;
      a.played += 1;
      b.played += 1;
      a.roundsWon += scoreA;
      a.roundsLost += scoreB;
      b.roundsWon += scoreB;
      b.roundsLost += scoreA;
      if (scoreA > scoreB) {
        a.wins += 1;
        b.losses += 1;
        a.points += POINTS_WIN;
      } else {
        b.wins += 1;
        a.losses += 1;
        b.points += POINTS_WIN;
      }
    }
    const list = [...rows.values()];
    for (const row of list) row.roundDiff = row.roundsWon - row.roundsLost;

    // Tie-break по ТЗ п. 12.3: очки → личные встречи → разница раундов → выигранные раунды.
    const headToHead = (a: StandingRow, b: StandingRow): number => {
      const direct = matches.filter(
        (m) =>
          (m.aUserId === a.userId && m.bUserId === b.userId) ||
          (m.aUserId === b.userId && m.bUserId === a.userId),
      );
      let aWins = 0;
      let bWins = 0;
      for (const m of direct) {
        const aFirst = m.aUserId === a.userId;
        const aScore = (aFirst ? m.scoreA : m.scoreB) ?? 0;
        const bScore = (aFirst ? m.scoreB : m.scoreA) ?? 0;
        if (aScore > bScore) aWins += 1;
        else bWins += 1;
      }
      return bWins - aWins;
    };

    list.sort(
      (a, b) =>
        b.points - a.points ||
        headToHead(a, b) ||
        b.roundDiff - a.roundDiff ||
        b.roundsWon - a.roundsWon ||
        a.nickname.localeCompare(b.nickname),
    );
    list.forEach((row, index) => {
      row.place = index + 1;
    });
    for (const row of list) {
      const entry = this.db.tournamentEntries.find((e) => e.tournamentId === tournament.id && e.userId === row.userId);
      if (entry) entry.place = row.place;
    }
    return list;
  }

  /** ТЗ п. 12.6: 50/30/20, остаток от округления — первому месту. */
  prizeSplit(total: number): [number, number, number] {
    const second = Math.floor(total * 0.3);
    const third = Math.floor(total * 0.2);
    return [total - second - third, second, third];
  }

  finish(actor: User, id: string): Tournament {
    const tournament = this.get(id);
    if (tournament.status !== 'IN PROGRESS') throw conflict('BAD_STATUS', 'Турнир не идёт.');
    const unfinished = this.matches(id).filter((m) => m.status === 'SCHEDULED' || m.status === 'IN PROGRESS');
    if (unfinished.length) throw conflict('MATCHES_PENDING', `Осталось матчей: ${unfinished.length}.`);
    const standings = this.standings(id);
    tournament.status = 'COMPLETED';
    tournament.finishedAt = this.ctx.now();
    const [first, second, third] = this.prizeSplit(tournament.prizeAmount);
    for (const row of standings) {
      const prize = row.place === 1 ? first : row.place === 2 ? second : row.place === 3 ? third : 0;
      this.ctx.notify(row.userId, 'tournament', {
        text:
          `🏁 Турнир «${tournament.title}» завершён. Место: ${row.place}.` +
          (prize ? ` Приз: ${prize} ${tournament.prizeType === 'STARS' ? '★' : ''} (выдаётся STAFF в течение 72 часов).` : ''),
      });
    }
    this.ctx.audit({ actorId: actor.id, action: 'tournament.finish', targetType: 'tournament', targetId: id });
    this.ctx.changed();
    return tournament;
  }

  private updatePlaces(tournament: Tournament): void {
    const standings = this.standings(tournament.id);
    for (const row of standings) {
      const entry = this.db.tournamentEntries.find((e) => e.tournamentId === tournament.id && e.userId === row.userId);
      if (entry) entry.place = row.place;
    }
  }

  assertStaff(user: User): void {
    if (user.role === 'PLAYER') throw forbidden('STAFF_ONLY', 'Доступно только персоналу.');
  }
}
