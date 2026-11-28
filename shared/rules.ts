export type Mode = '5v5' | '1v1';
export type Side = 'ct' | 't';

export const ELO_FLOOR = 100;
export const START_ELO = 800;
export const PRO_THRESHOLD = 3000;
export const ELO_DELTA: Record<Mode, number> = { '5v5': 25, '1v1': 15 };

export const MAP_POOL: Record<Mode, string[]> = {
  '5v5': ['Dust Yard', 'Harbor', 'Inferno Gate', 'Overpass'],
  '1v1': ['Arena', 'Pit', 'Bridge'],
};

export const GAME_FORMAT: Record<Mode, { name: string; target: number; rounds: number }> = {
  '5v5': { name: 'Premier', target: 9, rounds: 16 },
  '1v1': { name: 'Duel', target: 5, rounds: 8 },
};

export interface LevelBand {
  label: string;
  min: number;
  max: number;
  color: string;
}

const WHITE = '#E5E7EB';
const GREEN = '#22C55E';
const YELLOW = '#EAB308';
const ORANGE = '#F97316';
const RED = '#EF4444';

export const LEVELS: LevelBand[] = [
  { label: '1', min: 100, max: 500, color: WHITE },
  { label: '2', min: 501, max: 750, color: GREEN },
  { label: '3', min: 751, max: 900, color: GREEN },
  { label: '4', min: 901, max: 1050, color: YELLOW },
  { label: '5', min: 1051, max: 1200, color: YELLOW },
  { label: '6', min: 1201, max: 1300, color: YELLOW },
  { label: '7', min: 1301, max: 1530, color: YELLOW },
  { label: '8', min: 1531, max: 1750, color: ORANGE },
  { label: '9', min: 1751, max: 1999, color: ORANGE },
  { label: '10', min: 2000, max: 2999, color: RED },
  { label: 'PRO', min: 3000, max: Infinity, color: ORANGE },
];

export function getLevel(elo: number): LevelBand {
  return LEVELS.find((l) => elo >= l.min && elo <= l.max) ?? LEVELS[0];
}

export function levelProgress(elo: number): number {
  const band = getLevel(elo);
  if (band.max === Infinity) return 1;
  return Math.min(1, Math.max(0, (elo - band.min) / (band.max + 1 - band.min)));
}

export function eloOf(p: { elo5: number; elo1: number }, mode: Mode): number {
  return mode === '5v5' ? p.elo5 : p.elo1;
}

export function avg(nums: number[]): number {
  return nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : 0;
}

/** ±100 → ±500 за 180 секунд, дальше ±500 (ТЗ п. 7.2). */
export function searchRange(elapsedSec: number): number {
  if (elapsedSec < 30) return 100;
  if (elapsedSec < 60) return 200;
  if (elapsedSec < 90) return 300;
  if (elapsedSec < 120) return 350;
  if (elapsedSec < 150) return 400;
  if (elapsedSec < 180) return 450;
  return 500;
}

export function applyElo(mode: Mode, before: number, won: boolean) {
  const raw = won ? before + ELO_DELTA[mode] : before - ELO_DELTA[mode];
  const after = Math.max(ELO_FLOOR, raw);
  return { after, delta: after - before, floorProtection: !won && raw < ELO_FLOOR };
}

/** Ничьих нет: до target побед, при (target-1):(target-1) — овертайм/Sudden Death. */
export function validateScore(mode: Mode, a: number, b: number): string | null {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
    return 'Счёт должен быть целым неотрицательным числом.';
  }
  if (a === b) return 'Ничья невозможна: нужен овертайм или Sudden Death.';
  const { target } = GAME_FORMAT[mode];
  const winner = Math.max(a, b);
  const loser = Math.min(a, b);
  if (loser <= target - 2) {
    return winner === target ? null : `Матч идёт до ${target} побед: у победителя должно быть ровно ${target}.`;
  }
  if (winner < target || winner - loser > 2) {
    return `При счёте ${target - 1}:${target - 1} обязателен овертайм (MR3) или Sudden Death.`;
  }
  return null;
}

/** Ограничения пати Ranked 5×5 (ТЗ п. 7.3). */
export function validateParty(elos: number[]): string | null {
  const n = elos.length;
  if (n === 1) return null;
  if (n === 4) return 'Пати из 4 игроков запрещено.';
  if (n > 5) return 'В пати не может быть больше 5 игроков.';
  if (n < 1) return 'Пати пустое.';
  const pro = elos.filter((e) => e >= PRO_THRESHOLD).length;
  if (pro > 0 && pro < n) return 'Нельзя смешивать PRO (3000+) и не-PRO игроков в одном пати.';
  const spread = Math.max(...elos) - Math.min(...elos);
  const limit = n === 5 ? 1000 : 600;
  if (spread > limit) return `Разброс ELO в пати (${spread}) больше допустимых ${limit}.`;
  return null;
}