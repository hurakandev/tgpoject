export * from '../shared/rules';

export interface Tournament {
  id: string;
  title: string;
  mode: '5v5' | '1v1';
  status: 'REGISTRATION OPEN' | 'IN PROGRESS' | 'COMPLETED';
  prizeAmount: number;
  prizeType: 'STARS' | 'CASH' | 'REWARD_ITEM' | 'NONE';
  startsAt: string;
  capacity: 4 | 8 | 16 | 32;
  registered: number;
}

export const TOURNAMENTS: Tournament[] = [
  {
    id: 't1',
    title: 'Clutch Weekly Cup #12',
    mode: '5v5',
    status: 'REGISTRATION OPEN',
    prizeAmount: 15000,
    prizeType: 'STARS',
    startsAt: '2026-12-05T17:00:00Z',
    capacity: 8,
    registered: 5,
  },
  {
    id: 't2',
    title: 'Duel Masters',
    mode: '1v1',
    status: 'REGISTRATION OPEN',
    prizeAmount: 5000,
    prizeType: 'STARS',
    startsAt: '2026-12-01T16:00:00Z',
    capacity: 8,
    registered: 6,
  },
  {
    id: 't3',
    title: 'Winter Open',
    mode: '5v5',
    status: 'REGISTRATION OPEN',
    prizeAmount: 15000,
    prizeType: 'STARS',
    startsAt: '2026-12-03T15:00:00Z',
    capacity: 4,
    registered: 2,
  },
  {
    id: 't4',
    title: 'Night Duel Sprint',
    mode: '1v1',
    status: 'REGISTRATION OPEN',
    prizeAmount: 1000,
    prizeType: 'STARS',
    startsAt: '2026-11-30T19:00:00Z',
    capacity: 4,
    registered: 1,
  },
  {
    id: 't5',
    title: 'Autumn Major',
    mode: '5v5',
    status: 'IN PROGRESS',
    prizeAmount: 50000,
    prizeType: 'STARS',
    startsAt: '2026-11-27T15:00:00Z',
    capacity: 8,
    registered: 8,
  },
];

/** ТЗ п. 1.5: ровно 2 турнира REGISTRATION OPEN, по призу ↓, затем по дате старта ↑. */
export function featuredTournaments(list: Tournament[]): Tournament[] {
  return list
    .filter((t) => t.status === 'REGISTRATION OPEN')
    .sort((a, b) => b.prizeAmount - a.prizeAmount || Date.parse(a.startsAt) - Date.parse(b.startsAt))
    .slice(0, 2);
}

export function formatPrize(t: Tournament): string {
  if (t.prizeType === 'NONE') return 'Без приза';
  const unit = t.prizeType === 'STARS' ? '★' : t.prizeType === 'CASH' ? '₽' : '';
  return `${t.prizeAmount.toLocaleString('ru-RU')} ${unit}`.trim();
}

export function formatDate(value: string | number): string {
  return new Date(value).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
