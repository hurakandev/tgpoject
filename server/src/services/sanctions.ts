import type { AccountStatus, Sanction, SanctionLevel, User } from '../types';

const RANKED_BLOCKING: SanctionLevel[] = ['L2_RANKED_BAN', 'L3_SUSPENSION', 'L4_BAN'];

export function isSanctionActive(sanction: Sanction, now: number): boolean {
  return sanction.status === 'ACTIVE' && (sanction.expiresAt === null || sanction.expiresAt > now);
}

export function activeSanctions(sanctions: Sanction[], userId: string, now: number): Sanction[] {
  return sanctions.filter((s) => s.userId === userId && isSanctionActive(s, now));
}

/** ТЗ п. 3.9: статус аккаунта вычисляется из активных санкций и cooldown-а. */
export function accountStatus(user: User, sanctions: Sanction[], now: number): AccountStatus {
  const active = activeSanctions(sanctions, user.id, now);
  if (active.some((s) => s.level === 'L4_BAN')) return 'BANNED';
  if (active.some((s) => s.level === 'L3_SUSPENSION')) return 'SUSPENDED';
  if (user.cooldownUntil > now) return 'RESTRICTED';
  if (active.some((s) => RANKED_BLOCKING.includes(s.level))) return 'RESTRICTED';
  if (active.length) return 'RESTRICTED';
  return 'ACTIVE';
}

export function rankedAllowed(user: User, sanctions: Sanction[], now: number): { ok: boolean; reason?: string } {
  const status = accountStatus(user, sanctions, now);
  if (status === 'ACTIVE') return { ok: true };
  if (status === 'BANNED') return { ok: false, reason: 'Аккаунт заблокирован бессрочно.' };
  if (status === 'SUSPENDED') return { ok: false, reason: 'Аккаунт временно заблокирован.' };
  if (user.cooldownUntil > now) {
    const minutes = Math.ceil((user.cooldownUntil - now) / 60_000);
    return { ok: false, reason: `Ranked cooldown ещё ${minutes} мин.` };
  }
  return { ok: false, reason: 'Активные ограничения не позволяют играть Ranked.' };
}

export function socialAllowed(user: User, sanctions: Sanction[], now: number): boolean {
  const status = accountStatus(user, sanctions, now);
  return status === 'ACTIVE' || status === 'RESTRICTED';
}
