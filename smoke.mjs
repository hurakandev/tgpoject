/**
 * Проверка живого сервера: вход, очередь, матч, друзья, ЛС, скриншот, турнир, админка.
 * Запуск: node scripts/smoke.mjs [http://127.0.0.1:8787]
 */
const root = process.argv[2] ?? 'http://127.0.0.1:8787';
const base = `${root}/api/v1`;
const ADMIN_KEY = process.env.ADMIN_KEY ?? 'dev-admin';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAASUlEQVRYhe2WwQkAQAzCOoWLOn1+N0aPEugAIho7NF/drCtAQdGhmiFsWdbxg2CMDtUMYcuyDiF80KJDNUPYssihCMY6HRwe1wfyegyI362AdQAAAABJRU5ErkJggg==',
  'base64',
);

async function call(method, path, { token, body, admin } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(admin ? { 'x-admin-key': ADMIN_KEY } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${data?.code}: ${data?.message}`);
  return data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (text) => console.log(`• ${text}`);

const health = await call('GET', '/health');
step(`health ok, драйвер хранилища: ${health.driver}`);

const suffix = Math.floor(Math.random() * 10000);
const me = await call('POST', '/auth/dev', { body: { nickname: `smoke${suffix}` } });
const friend = await call('POST', '/auth/dev', { body: { nickname: `friend${suffix}` } });
step(`вход: ${me.me.nickname} и ${friend.me.nickname}`);

// --- друзья и ЛС
await call('POST', '/friends/requests', { token: me.token, body: { toUserId: friend.me.id } });
const friendInbox = await call('GET', '/friends', { token: friend.token });
const requestId = friendInbox.requests.incoming[0].id;
await call('POST', `/friends/requests/${requestId}/accept`, { token: friend.token });
const friends = await call('GET', '/friends', { token: me.token });
step(`друзья: ${friends.friends.map((f) => f.nickname).join(', ')}`);

await call('POST', `/dm/${friend.me.id}`, { token: me.token, body: { text: 'привет!' } });
const dialog = await call('GET', `/dm/${me.me.id}`, { token: friend.token });
step(`личное сообщение доставлено: "${dialog.messages[0].text}"`);

let linkRejected = false;
try {
  await call('POST', `/dm/${friend.me.id}`, { token: me.token, body: { text: 'зайди на https://example.com' } });
} catch (error) {
  linkRejected = error.message.includes('TEXT_ONLY');
}
step(`ссылки в ЛС запрещены: ${linkRejected ? 'да' : 'НЕТ'}`);

// --- очередь и матч с ботом
await call('POST', '/dev/elo', { token: me.token, body: { mode: '1v1', value: 1200 } });
const search = await call('POST', '/dev/demo/search', { token: me.token, body: { mode: '1v1', bots: 1 } });
const matchId = search.match.id;
step(`очередь → матч ${matchId}, фаза ${search.match.phase}, игроков ${search.match.totalPlayers}`);

await sleep(1200);
let state = await call('GET', '/state', { token: me.token });
step(`приняли: ${state.match.acceptedCount}/${state.match.totalPlayers}`);
await call('POST', `/matches/${matchId}/accept`, { token: me.token });
await sleep(1500);
state = await call('GET', '/state', { token: me.token });
step(`после принятия фаза: ${state.match.phase}, банов: ${state.match.bans.length}`);

// --- загрузка скриншота
const form = new FormData();
form.append('kind', 'RESULT');
form.append('matchId', matchId);
form.append('file', new Blob([PNG], { type: 'image/png' }), 'scoreboard.png');
const uploadRes = await fetch(`${base}/uploads`, {
  method: 'POST',
  headers: { authorization: `Bearer ${me.token}` },
  body: form,
});
const uploadData = await uploadRes.json();
if (!uploadRes.ok) throw new Error(`upload → ${uploadRes.status} ${uploadData?.code}`);
step(`скриншот принят: ${uploadData.upload.id}, ${uploadData.upload.size} байт, sha256 ${uploadData.upload.sha256.slice(0, 12)}…`);

let duplicateRejected = false;
try {
  const other = await call('GET', `/uploads/${uploadData.upload.id}`, { token: friend.token });
  void other;
} catch {
  duplicateRejected = true;
}
step(`доступ чужим игрокам закрыт: ${duplicateRejected ? 'да' : 'НЕТ'}`);

// --- админка и турнир
const stats = await call('GET', '/admin/stats', { admin: true });
step(`админ-сводка: игроков ${stats.users}, в очереди ${stats.inQueue}, файлов ${stats.uploads}`);

const tournament = await call('POST', '/admin/tournaments', {
  admin: true,
  body: {
    title: `Smoke Cup ${suffix}`,
    mode: '5v5',
    capacity: 4,
    prizeAmount: 12000,
    prizeType: 'STARS',
    startsAt: Date.now() + 3600_000,
  },
});
await call('POST', `/tournaments/${tournament.tournament.id}/register`, { token: me.token });
const detail = await call('GET', `/tournaments/${tournament.tournament.id}`);
step(
  `турнир «${detail.tournament.title}»: статус ${detail.tournament.status}, участников ${detail.entries.length}, призы ${detail.prizes.join('/')}`,
);

const outbox = await call('GET', '/dev/outbox');
const kinds = [...new Set(outbox.messages.map((m) => m.kind))];
step(`сообщения бота: ${kinds.join(', ')}`);
const withButtons = outbox.messages.find((m) => m.buttons.length);
if (withButtons) {
  console.log(`  ${withButtons.text.split('\n').join('\n  ')}`);
  console.log(`  кнопки: ${withButtons.buttons.map((row) => row.map((b) => `[${b.text}]`).join(' ')).join(' / ')}`);
}

const audit = await call('GET', '/admin/audit', { admin: true });
step(`журнал аудита: ${audit.entries.length} записей, последняя — ${audit.entries[0]?.action}`);

console.log('OK — живой прогон всех разделов прошёл');
