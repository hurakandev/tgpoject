import crypto from 'node:crypto';

export interface TgUser {
  id: string;
  username?: string;
  first_name?: string;
}

const encoder = new URLSearchParams();

/** Проверка Telegram WebApp initData (HMAC-SHA256 c секретом "WebAppData"). */
export function verifyInitData(initData: string, botToken: string, maxAgeSec = 86_400): TgUser | null {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const pairs: string[] = [];
  const keys = [...params.keys()].sort();
  for (const key of keys) pairs.push(`${key}=${params.get(key)}`);
  const dataCheckString = pairs.join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(hash.toLowerCase(), 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const authDate = Number(params.get('auth_date') ?? 0);
  if (authDate && Date.now() / 1000 - authDate > maxAgeSec) return null;
  return parseUser(params.get('user'));
}

/** Dev-режим: разбор initData без подписи (когда TELEGRAM_BOT_TOKEN не задан). */
export function parseUnsignedInitData(initData: string): TgUser | null {
  const params = new URLSearchParams(initData);
  return parseUser(params.get('user')) ?? parseUser(initData);
}

export function parseUser(raw: string | null): TgUser | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as { id?: number; username?: string; first_name?: string };
    if (!data || data.id === undefined) return null;
    return { id: String(data.id), username: data.username, first_name: data.first_name };
  } catch {
    return null;
  }
}

export function buildCallbackData(messageId: string, index: number): string {
  return `${messageId}|${index}`;
}

export function parseCallbackData(data: string): { messageId: string; index: number } | null {
  const [messageId, indexRaw] = data.split('|');
  const index = Number(indexRaw);
  if (!messageId || !Number.isInteger(index)) return null;
  return { messageId, index };
}

export { encoder };
