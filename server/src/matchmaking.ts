import { PRO_THRESHOLD, searchRange, type Mode, type Side } from '../../shared/rules';
import type { MatchPlayer, QueueEntry, User } from './types';

export interface Candidate {
  entry: QueueEntry;
  elo: number;
  pro: boolean;
  lowKarma: boolean;
  range: number;
  size: number;
}

export function candidateOf(entry: QueueEntry, users: User[], mode: Mode, now: number): Candidate {
  const members = entry.userIds
    .map((id) => users.find((u) => u.id === id))
    .filter((u): u is User => !!u);
  const elos = members.map((m) => (mode === '5v5' ? m.elo5 : m.elo1));
  const elo = elos.reduce((a, b) => a + b, 0) / (elos.length || 1);
  return {
    entry,
    elo,
    pro: elos.length > 0 && elos.every((e) => e >= PRO_THRESHOLD),
    lowKarma: members.some((m) => m.karma.low),
    range: searchRange((now - entry.joinedAt) / 1000),
    size: entry.userIds.length,
  };
}

function compatible(a: Candidate, b: Candidate): boolean {
  return (
    a.pro === b.pro &&
    a.lowKarma === b.lowKarma &&
    Math.abs(a.elo - b.elo) <= Math.max(a.range, b.range)
  );
}

const MAX_NODES = 20_000;

/** Подбор состава на 10 игроков: пати 1/2/3/5 должны в сумме дать 10. */
export function find5v5(candidates: Candidate[]): Candidate[] | null {
  const sorted = [...candidates].sort(
    (a, b) => Number(b.entry.priority) - Number(a.entry.priority) || a.entry.joinedAt - b.entry.joinedAt,
  );
  for (const anchor of sorted) {
    const pool = sorted.filter((c) => c.entry.id !== anchor.entry.id && compatible(anchor, c));
    let nodes = 0;
    const picked: Candidate[] = [];
    const dfs = (start: number, need: number): boolean => {
      if (need === 0) return true;
      if (nodes++ > MAX_NODES) return false;
      for (let i = start; i < pool.length; i++) {
        const c = pool[i];
        if (c.size > need) continue;
        picked.push(c);
        if (dfs(i + 1, need - c.size)) return true;
        picked.pop();
      }
      return false;
    };
    if (dfs(0, 10 - anchor.size)) return [anchor, ...picked];
  }
  return null;
}

/** 1×1: два одиночных игрока в диапазоне. */
export function find1v1(candidates: Candidate[]): [Candidate, Candidate] | null {
  const sorted = [...candidates].sort(
    (a, b) => Number(b.entry.priority) - Number(a.entry.priority) || a.entry.joinedAt - b.entry.joinedAt,
  );
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (compatible(sorted[i], sorted[j])) return [sorted[i], sorted[j]];
    }
  }
  return null;
}

/** Балансировка: пати не дробим, минимизируем разницу суммы ELO между сторонами. */
export function splitTeams(
  entries: QueueEntry[],
  users: User[],
  mode: Mode,
): { ct: MatchPlayer[]; t: MatchPlayer[] } | null {
  const parties: MatchPlayer[][] = entries.map((e) =>
    e.userIds
      .map((id) => users.find((u) => u.id === id))
      .filter((u): u is User => !!u)
      .map((u) => ({
        userId: u.id,
        nickname: u.nickname,
        elo: mode === '5v5' ? u.elo5 : u.elo1,
        side: 'ct' as Side,
        accepted: false,
        acceptedAt: null,
      })),
  );
  const total = parties.reduce((s, g) => s + g.length, 0);
  if (total % 2 !== 0) return null;
  const half = total / 2;
  const eloSum = (g: MatchPlayer[]) => g.reduce((s, p) => s + p.elo, 0);

  let best: { ct: MatchPlayer[]; t: MatchPlayer[] } | null = null;
  let bestDiff = Infinity;

  const dfs = (
    idx: number,
    ctGroups: MatchPlayer[][],
    tGroups: MatchPlayer[][],
    ctSize: number,
    tSize: number,
    ctElo: number,
    tElo: number,
  ): void => {
    if (idx === parties.length) {
      if (ctSize === half && tSize === half) {
        const diff = Math.abs(ctElo - tElo);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = { ct: ctGroups.flat(), t: tGroups.flat() };
        }
      }
      return;
    }
    const g = parties[idx];
    if (ctSize + g.length <= half) {
      ctGroups.push(g);
      dfs(idx + 1, ctGroups, tGroups, ctSize + g.length, tSize, ctElo + eloSum(g), tElo);
      ctGroups.pop();
    }
    if (tSize + g.length <= half) {
      tGroups.push(g);
      dfs(idx + 1, ctGroups, tGroups, ctSize, tSize + g.length, ctElo, tElo + eloSum(g));
      tGroups.pop();
    }
  };
  dfs(0, [], [], 0, 0, 0, 0);

  if (!best) return null;
  const chosen = best as { ct: MatchPlayer[]; t: MatchPlayer[] };
  return {
    ct: chosen.ct.map((p) => ({ ...p, side: 'ct' as Side })),
    t: chosen.t.map((p) => ({ ...p, side: 't' as Side })),
  };
}
