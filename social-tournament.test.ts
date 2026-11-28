import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp, type AppHandle } from '../src/app';
import { computeKarma } from '../src/services/karma';

const ADMIN = 'test-admin';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAASUlEQVRYhe2WwQkAQAzCOoWLOn1+N0aPEugAIho7NF/drCtAQdGhmiFsWdbxg2CMDtUMYcuyDiF80KJDNUPYssihCMY6HRwe1wfyegyI362AdQAAAABJRU5ErkJggg==',
  'base64',
);

interface ReqOptions {
  token?: string;
  body?: unknown;
  admin?: boolean;
  raw?: Buffer;
  contentType?: string;
}

async function harness() {
  const clock = { t: 1_700_000_000_000 };
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clutch-uploads-'));
  const app = createApp({
    dataFile: null,
    ticker: false,
    adminKey: ADMIN,
    uploadsDir,
    now: () => clock.t,
  });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}/api/v1`;

  async function req(method: string, pathname: string, opts: ReqOptions = {}) {
    const res = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        ...(opts.raw
          ? { 'content-type': opts.contentType ?? 'application/octet-stream' }
          : opts.body !== undefined
            ? { 'content-type': 'application/json' }
            : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.admin ? { 'x-admin-key': ADMIN } : {}),
      },
      body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { rawLength: text.length };
    }
    return { status: res.status, data, headers: res.headers };
  }

  async function login(nickname: string) {
    const res = await req('POST', '/auth/dev', { body: { nickname } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return { token: res.data.token as string, id: res.data.me.id as string };
  }

  return {
    app: app as AppHandle,
    uploadsDir,
    port,
    req,
    login,
    advance(ms: number) {
      clock.t += ms;
      app.tick();
    },
    async stop() {
      await app.close();
      fs.rmSync(uploadsDir, { recursive: true, force: true });
    },
  };
}

function multipart(
  fields: Record<string, string>,
  file: { filename: string; mime: string; bytes: Buffer },
): { raw: Buffer; contentType: string } {
  const boundary = '----clutchtest';
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  parts.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.mime}\r\n\r\n`,
    ),
  );
  parts.push(file.bytes);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { raw: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

test('Друзья и личные сообщения: заявка, принятие, только текст', async () => {
  const h = await harness();
  const alice = await h.login('alice');
  const bob = await h.login('bob');
  const carl = await h.login('carl');

  const request = await h.req('POST', '/friends/requests', { token: alice.token, body: { toUserId: bob.id } });
  assert.equal(request.status, 200, JSON.stringify(request.data));

  const bobFriends = await h.req('GET', '/friends', { token: bob.token });
  assert.equal(bobFriends.data.requests.incoming.length, 1);

  const accepted = await h.req('POST', `/friends/requests/${bobFriends.data.requests.incoming[0].id}/accept`, {
    token: bob.token,
  });
  assert.equal(accepted.status, 200);
  const aliceFriends = await h.req('GET', '/friends', { token: alice.token });
  assert.equal(aliceFriends.data.friends.length, 1);
  assert.equal(aliceFriends.data.friends[0].nickname, 'bob');

  const message = await h.req('POST', `/dm/${bob.id}`, { token: alice.token, body: { text: 'привет, го катку' } });
  assert.equal(message.status, 200, JSON.stringify(message.data));

  const withLink = await h.req('POST', `/dm/${bob.id}`, { token: alice.token, body: { text: 'смотри https://x.com' } });
  assert.equal(withLink.status, 400);
  assert.equal(withLink.data.code, 'TEXT_ONLY');

  const notFriends = await h.req('POST', `/dm/${alice.id}`, { token: carl.token, body: { text: 'привет' } });
  assert.equal(notFriends.status, 403);
  assert.equal(notFriends.data.code, 'NOT_FRIENDS');

  const unread = await h.req('GET', '/dm', { token: bob.token });
  assert.equal(unread.data.unread, 1);
  const conversation = await h.req('GET', `/dm/${alice.id}`, { token: bob.token });
  assert.equal(conversation.data.messages.length, 1);
  const afterRead = await h.req('GET', '/dm', { token: bob.token });
  assert.equal(afterRead.data.unread, 0);

  const removed = await h.req('DELETE', `/friends/${bob.id}`, { token: alice.token });
  assert.equal(removed.status, 200);
  const gone = await h.req('POST', `/dm/${bob.id}`, { token: alice.token, body: { text: 'ещё раз' } });
  assert.equal(gone.status, 403);

  await h.stop();
});

test('Карма: расчёт последних 50 оценок за 90 дней и порог LOW KARMA', () => {
  const now = 1_700_000_000_000;
  const ratings = [
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `k${i}`,
      matchId: `m${i}`,
      raterId: `r${i}`,
      targetId: 'target',
      value: 1,
      createdAt: now - i * 1000,
    })),
  ];
  const low = computeKarma(ratings as never, 'target', now);
  assert.equal(low.value.toFixed(1), '1.0');
  assert.equal(low.category, 'LOW');
  assert.equal(low.low, true, 'при 5 уникальных оценках и значении <= 3.0 включается LOW KARMA');

  const four = computeKarma(ratings.slice(0, 4) as never, 'target', now);
  assert.equal(four.low, false, 'нужно минимум 5 уникальных оценивших');

  const excellent = computeKarma(
    [
      { id: 'a', matchId: 'm', raterId: 'r1', targetId: 't', value: 5, createdAt: now },
      { id: 'b', matchId: 'm2', raterId: 'r2', targetId: 't', value: 4, createdAt: now },
    ] as never,
    't',
    now,
  );
  assert.equal(excellent.value.toFixed(1), '4.5');
  assert.equal(excellent.category, 'EXCELLENT');

  const old = computeKarma(
    [{ id: 'c', matchId: 'm', raterId: 'r1', targetId: 't', value: 5, createdAt: now - 91 * 24 * 3600_000 }] as never,
    't',
    now,
  );
  assert.equal(old.count, 0, 'оценки старше 90 дней не учитываются');
});

test('Карма матча: оценка соперника, запрет повторов и самооценки', async () => {
  const h = await harness();
  const me = await h.login('rater');
  const demo = await h.req('POST', '/dev/demo/search', { token: me.token, body: { mode: '1v1', bots: 1 } });
  const matchId: string = demo.data.match.id;
  const opponentId: string = [...demo.data.match.sides.ct, ...demo.data.match.sides.t].find(
    (p: { userId: string }) => p.userId !== me.id,
  ).userId;

  h.advance(1000);
  await h.req('POST', `/matches/${matchId}/accept`, { token: me.token });
  h.advance(15_001);
  h.advance(15_001);
  let state = await h.req('GET', '/state', { token: me.token });
  if (state.data.match.me.isHost) {
    state = await h.req('POST', `/matches/${matchId}/room`, { token: me.token, body: { code: 'CLUTCH-3333' } });
  } else {
    h.advance(2000);
    state = await h.req('GET', '/state', { token: me.token });
  }
  assert.equal(state.data.match.phase, 'IN_PROGRESS');
  await h.req('POST', `/matches/${matchId}/result`, {
    token: me.token,
    body: { won: true, ourScore: 5, theirScore: 2 },
  });
  h.advance(2000);
  const done = await h.req('GET', '/state', { token: me.token });
  assert.equal(done.data.match.phase, 'COMPLETED');

  const pending = await h.req('GET', `/karma/pending/${matchId}`, { token: me.token });
  assert.equal(pending.data.pending.length, 1);

  const rated = await h.req('POST', '/karma', {
    token: me.token,
    body: { matchId, targetId: opponentId, value: 5 },
  });
  assert.equal(rated.status, 200, JSON.stringify(rated.data));
  assert.equal(rated.data.applied, true);

  const duplicate = await h.req('POST', '/karma', {
    token: me.token,
    body: { matchId, targetId: opponentId, value: 1 },
  });
  assert.equal(duplicate.status, 409);

  const self = await h.req('POST', '/karma', { token: me.token, body: { matchId, targetId: me.id, value: 5 } });
  assert.equal(self.status, 400);

  const summary = await h.req('GET', `/karma/${opponentId}`, { token: me.token });
  assert.equal(summary.data.karma.value, 5);
  assert.equal(summary.data.karma.category, 'EXCELLENT');

  await h.stop();
});

test('Загрузка скриншотов: форматы, дубликаты и доступ по подписанной ссылке', async () => {
  const h = await harness();
  const me = await h.login('uploader');
  const other = await h.login('stranger');

  const first = await h.req('POST', '/uploads', {
    token: me.token,
    ...multipart({ kind: 'RESULT' }, { filename: 'score.png', mime: 'image/png', bytes: PNG }),
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.upload.mime, 'image/png');
  assert.equal(first.data.upload.sha256.length, 64);
  assert.match(first.data.upload.phash, /^[0-9a-f]{16}$/, 'перцептивный хеш считается через sharp');
  assert.match(first.data.upload.url, /\/uploads\/up_/);

  const duplicate = await h.req('POST', '/uploads', {
    token: me.token,
    ...multipart({ kind: 'RESULT' }, { filename: 'score.png', mime: 'image/png', bytes: PNG }),
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.data.code, 'SCREENSHOT_REUSED');

  const svg = await h.req('POST', '/uploads', {
    token: me.token,
    ...multipart(
      { kind: 'RESULT' },
      { filename: 'x.svg', mime: 'image/svg+xml', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>') },
    ),
  });
  assert.equal(svg.status, 400);
  assert.equal(svg.data.code, 'SVG_FORBIDDEN');

  const text = await h.req('POST', '/uploads', {
    token: me.token,
    ...multipart({ kind: 'RESULT' }, { filename: 'note.txt', mime: 'image/png', bytes: Buffer.from('hello world!!') }),
  });
  assert.equal(text.status, 400);
  assert.equal(text.data.code, 'UNKNOWN_FORMAT');

  const tooBig = await h.req('POST', '/uploads', {
    token: me.token,
    ...multipart(
      { kind: 'DISPUTE' },
      { filename: 'big.png', mime: 'image/png', bytes: Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]) },
    ),
  });
  assert.equal(tooBig.status, 400);
  assert.equal(tooBig.data.code, 'FILE_TOO_LARGE');

  const uploadId: string = first.data.upload.id;
  const signedToken = first.data.upload.url.split('token=')[1];
  const withoutAccess = await h.req('GET', `/uploads/${uploadId}`);
  assert.equal(withoutAccess.status, 403);

  const strangerAccess = await h.req('GET', `/uploads/${uploadId}`, { token: other.token });
  assert.equal(strangerAccess.status, 403);

  const readable = await fetch(`http://127.0.0.1:${h.port}/api/v1/uploads/${uploadId}?token=${signedToken}`);
  assert.equal(readable.status, 200);
  assert.equal(readable.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await readable.arrayBuffer());
  assert.ok(bytes.length > 0);

  const adminList = await h.req('GET', '/admin/uploads', { admin: true });
  assert.equal(adminList.data.uploads.length, 1);

  await h.stop();
});

test('Турниры: создаёт только админ, сетка Round Robin, итоги и призовой фонд', async () => {
  const h = await harness();
  const players = [];
  for (let i = 0; i < 4; i++) players.push(await h.login(`tplayer${i}`));

  const denied = await h.req('POST', '/admin/tournaments', {
    token: players[0].token,
    body: { title: 'No', capacity: 4 },
  });
  assert.equal(denied.status, 403);

  const created = await h.req('POST', '/admin/tournaments', {
    admin: true,
    body: {
      title: 'Clutch Weekly Cup',
      mode: '5v5',
      capacity: 4,
      prizeAmount: 15000,
      prizeType: 'STARS',
      startsAt: 1_700_100_000_000,
    },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const tournamentId: string = created.data.tournament.id;
  assert.equal(created.data.tournament.status, 'REGISTRATION OPEN');

  for (const player of players) {
    const registered = await h.req('POST', `/tournaments/${tournamentId}/register`, { token: player.token });
    assert.equal(registered.status, 200, JSON.stringify(registered.data));
  }
  const again = await h.req('POST', `/tournaments/${tournamentId}/register`, { token: players[0].token });
  assert.equal(again.status, 409);

  const closed = await h.req('POST', `/admin/tournaments/${tournamentId}/close-registration`, {
    admin: true,
    body: { shrink: true },
  });
  assert.equal(closed.status, 200, JSON.stringify(closed.data));
  assert.equal(closed.data.tournament.status, 'IN PROGRESS');

  let detail = await h.req('GET', `/tournaments/${tournamentId}`);
  assert.equal(detail.data.matches.length, 6, '4 игрока: 3 раунда по 2 матча');
  const rounds = new Set(detail.data.matches.map((m: { round: number }) => m.round));
  assert.equal(rounds.size, 3, 'матчи внутри раунда идут параллельно');

  for (const match of detail.data.matches) {
    const result = await h.req('POST', `/admin/tournaments/${tournamentId}/matches/${match.id}/result`, {
      admin: true,
      body: { scoreA: 9, scoreB: 3 },
    });
    assert.equal(result.status, 200, JSON.stringify(result.data));
  }

  detail = await h.req('GET', `/tournaments/${tournamentId}`);
  const standings = detail.data.standings;
  const first = standings[0];
  assert.equal(standings.length, 4);
  assert.ok(first.points >= standings[1].points);
  assert.equal(detail.data.prizes[0], 7500, '50% первому месту, остаток от округления — тоже ему');

  const finished = await h.req('POST', `/admin/tournaments/${tournamentId}/finish`, { admin: true, body: {} });
  assert.equal(finished.status, 200, JSON.stringify(finished.data));
  assert.equal(finished.data.tournament.status, 'COMPLETED');

  await h.stop();
});

test('Админ-панель: санкции блокируют Ranked, роли и аудит', async () => {
  const h = await harness();
  const player = await h.login('sanctioned');
  const staff = await h.login('moderator');

  const stats = await h.req('GET', '/admin/stats', { admin: true });
  assert.equal(stats.status, 200);
  assert.ok(stats.data.users >= 2);

  const sanction = await h.req('POST', `/admin/users/${player.id}/sanction`, {
    admin: true,
    body: { level: 'L4_BAN', reason: 'Подтверждённый чит' },
  });
  assert.equal(sanction.status, 200, JSON.stringify(sanction.data));

  const blocked = await h.req('POST', '/matchmaking/search', { token: player.token, body: { mode: '5v5' } });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.code, 'RANKED_BLOCKED');

  const users = await h.req('GET', '/admin/users?q=sanctioned', { admin: true });
  assert.equal(users.data.users[0].status, 'BANNED');

  const lift = await h.req('POST', `/admin/sanctions/${sanction.data.sanction.id}/lift`, {
    admin: true,
    body: { reason: 'Апелляция удовлетворена' },
  });
  assert.equal(lift.status, 200);
  const afterLift = await h.req('GET', '/admin/users?q=sanctioned', { admin: true });
  assert.equal(afterLift.data.users[0].status, 'ACTIVE');

  const search = await h.req('POST', '/matchmaking/search', { token: player.token, body: { mode: '5v5' } });
  assert.equal(search.status, 200);
  await h.req('DELETE', '/matchmaking/search', { token: player.token });

  const role = await h.req('POST', `/admin/users/${staff.id}/role`, { admin: true, body: { role: 'MODERATOR' } });
  assert.equal(role.status, 200);
  const staffStats = await h.req('GET', '/admin/stats', { token: staff.token });
  assert.equal(staffStats.status, 200, 'MODERATOR видит панель');

  const playerDenied = await h.req('GET', '/admin/stats', { token: player.token });
  assert.equal(playerDenied.status, 403);

  const audit = await h.req('GET', '/admin/audit', { admin: true });
  const actions = audit.data.entries.map((e: { action: string }) => e.action);
  assert.ok(actions.includes('players.sanction'));
  assert.ok(actions.includes('players.sanction.lift'));
  assert.ok(actions.includes('staff.roles.edit'));

  await h.stop();
});
