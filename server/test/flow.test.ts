import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, type AppHandle } from '../src/app';

const ADMIN = 'test-admin';

interface ReqOptions {
  token?: string;
  body?: unknown;
  admin?: boolean;
}

async function harness() {
  const clock = { t: 1_700_000_000_000 };
  const app = createApp({
    dataFile: null,
    ticker: false,
    adminKey: ADMIN,
    now: () => clock.t,
  });
  const port = await app.listen(0);
  const base = `http://127.0.0.1:${port}/api/v1`;

  async function req(method: string, path: string, opts: ReqOptions = {}) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.admin ? { 'x-admin-key': ADMIN } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
  }

  async function login(nickname: string) {
    const res = await req('POST', '/auth/dev', { body: { nickname } });
    assert.equal(res.status, 200, `login ${nickname}: ${JSON.stringify(res.data)}`);
    return { token: res.data.token as string, id: res.data.me.id as string };
  }

  return {
    app: app as AppHandle,
    base,
    req,
    login,
    advance(ms: number) {
      clock.t += ms;
      app.tick();
    },
    async stop() {
      await app.close();
    },
  };
}

test('5v5: очередь 10 игроков → принятие → veto → комната → результат → ELO', async () => {
  const h = await harness();
  const players: { token: string; id: string }[] = [];
  for (let i = 0; i < 10; i++) players.push(await h.login(`player${i}`));

  for (const player of players) {
    const res = await h.req('POST', '/matchmaking/search', { token: player.token, body: { mode: '5v5' } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
  }

  const initial = await h.req('GET', '/state', { token: players[0].token });
  const match = initial.data.match;
  assert.ok(match, 'матч должен быть найден');
  assert.equal(match.phase, 'ACCEPTING');
  assert.equal(match.totalPlayers, 10);
  const matchId: string = match.id;

  // Все принимают матч.
  for (const player of players) {
    const res = await h.req('POST', `/matches/${matchId}/accept`, { token: player.token });
    assert.equal(res.status, 200);
  }
  const veto = await h.req('GET', '/state', { token: players[0].token });
  assert.equal(veto.data.match.phase, 'VETO');
  assert.equal(veto.data.match.maps.length, 4);

  // Три бана: два по тайм-ауту + один капитаном.
  h.advance(15_001);
  h.advance(15_001);
  const afterTwoBans = await h.req('GET', '/state', { token: players[0].token });
  assert.equal(afterTwoBans.data.match.bans.length, 2);

  const turnSide = afterTwoBans.data.match.bans.length % 2 === 0 ? 'ct' : 't';
  const actingCaptain = afterTwoBans.data.match.sides[turnSide].find((p: { isCaptain: boolean }) => p.isCaptain);
  const captain = players.find((p) => p.id === actingCaptain.userId)!;
  const remaining = afterTwoBans.data.match.maps.filter(
    (m: string) => !afterTwoBans.data.match.bans.some((b: { map: string }) => b.map === m),
  );
  const banRes = await h.req('POST', `/matches/${matchId}/ban`, {
    token: captain.token,
    body: { map: remaining[0] },
  });
  assert.equal(banRes.status, 200, JSON.stringify(banRes.data));
  assert.equal(banRes.data.match.phase, 'ROOM_SETUP');
  assert.ok(banRes.data.match.map, 'карта должна быть выбрана');

  const byId = new Map(players.map((p) => [p.id, p.token]));
  const hostId: string = banRes.data.match.hostUserId;
  const notHost = players.find((p) => p.id !== hostId)!;
  const forbidden = await h.req('POST', `/matches/${matchId}/room`, {
    token: notHost.token,
    body: { code: 'CLUTCH-1111' },
  });
  assert.equal(forbidden.status, 403);

  const badCode = await h.req('POST', `/matches/${matchId}/room`, {
    token: byId.get(hostId),
    body: { code: 'nope' },
  });
  assert.equal(badCode.status, 400);

  const room = await h.req('POST', `/matches/${matchId}/room`, {
    token: byId.get(hostId),
    body: { code: 'clutch-7777' },
  });
  assert.equal(room.status, 200, JSON.stringify(room.data));
  assert.equal(room.data.match.phase, 'IN_PROGRESS');
  assert.equal(room.data.match.roomCode, 'CLUTCH-7777');

  const ctCaptain = room.data.match.sides.ct.find((p: { isCaptain: boolean }) => p.isCaptain);
  const tCaptain = room.data.match.sides.t.find((p: { isCaptain: boolean }) => p.isCaptain);
  const ctToken = byId.get(ctCaptain.userId)!;
  const tToken = byId.get(tCaptain.userId)!;

  // Ничья запрещена.
  const draw = await h.req('POST', `/matches/${matchId}/result`, {
    token: ctToken,
    body: { won: true, ourScore: 8, theirScore: 8 },
  });
  assert.equal(draw.status, 400);

  // Победа CT 9:6.
  const first = await h.req('POST', `/matches/${matchId}/result`, {
    token: ctToken,
    body: { won: true, ourScore: 9, theirScore: 6 },
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.match.phase, 'RESULT_PENDING');

  // 20 параллельных подтверждений → ровно одно начисление ELO.
  const results = await Promise.all(
    Array.from({ length: 20 }, () => h.req('POST', `/matches/${matchId}/confirm`, { token: tToken })),
  );
  const okCount = results.filter((r) => r.status === 200).length;
  assert.equal(okCount, 1, `успешных подтверждений: ${okCount}`);

  const finished = await h.req('GET', '/state', { token: ctToken });
  assert.equal(finished.data.match.phase, 'COMPLETED');
  assert.equal(finished.data.match.outcome.ctScore, 9);
  assert.equal(finished.data.match.outcome.tScore, 6);

  for (const player of players) {
    const me = await h.req('GET', '/me', { token: player.token });
    const side = finished.data.match.sides.ct.some((p: { userId: string }) => p.userId === player.id) ? 'ct' : 't';
    const expected = side === 'ct' ? 825 : 775;
    assert.equal(me.data.elo5, expected, `${player.id} (${side})`);
    assert.equal(me.data.stats['5v5'].played, 1);
  }

  const history = await h.req('GET', '/matches/history', { token: ctToken });
  assert.equal(history.data.matches.length, 1);
  assert.equal(history.data.matches[0].won, true);
  assert.equal(history.data.matches[0].delta, 25);

  await h.stop();
});

test('Принятие: тайм-аут возвращает матч в очередь, а повторный пропуск даёт cooldown', async () => {
  const h = await harness();
  const players: { token: string; id: string }[] = [];
  for (let i = 0; i < 10; i++) players.push(await h.login(`miss${i}`));
  for (const player of players) {
    await h.req('POST', '/matchmaking/search', { token: player.token, body: { mode: '5v5' } });
  }
  const state = await h.req('GET', '/state', { token: players[0].token });
  assert.equal(state.data.match.phase, 'ACCEPTING');

  // Никто не принял за 30 секунд.
  h.advance(30_001);
  const cancelled = await h.req('GET', '/state', { token: players[0].token });
  assert.equal(cancelled.data.match.phase, 'CANCELLED');
  const after = await h.req('GET', '/me', { token: players[0].token });
  assert.equal(after.data.inQueue, null);

  // Второй пропуск за 24 часа → Ranked cooldown.
  for (const player of players) {
    await h.req('POST', '/matchmaking/search', { token: player.token, body: { mode: '5v5' } });
  }
  h.advance(30_001);
  const me = await h.req('GET', '/me', { token: players[0].token });
  assert.ok(me.data.cooldownUntil > 0, 'должен быть назначен cooldown');
  const retry = await h.req('POST', '/matchmaking/search', { token: players[0].token, body: { mode: '5v5' } });
  assert.equal(retry.status, 409);
  assert.equal(retry.data.code, 'COOLDOWN');

  await h.stop();
});

test('1v1 с демо-ботом: бот принимает, банит, создаёт комнату и подтверждает результат', async () => {
  const h = await harness();
  const me = await h.login('duelist');
  await h.req('POST', '/dev/elo', { token: me.token, body: { mode: '1v1', value: 1000 } });

  const demo = await h.req('POST', '/dev/demo/search', { token: me.token, body: { mode: '1v1', bots: 1 } });
  assert.equal(demo.status, 200, JSON.stringify(demo.data));
  const matchId: string = demo.data.match.id;
  assert.equal(demo.data.match.phase, 'ACCEPTING');
  assert.equal(demo.data.match.totalPlayers, 2);

  // Бот принимает, человек — тоже.
  h.advance(1000);
  const accept = await h.req('POST', `/matches/${matchId}/accept`, { token: me.token });
  assert.equal(accept.data.match.phase, 'VETO');

  // 3 карты, 2 бана по тайм-ауту.
  h.advance(15_001);
  h.advance(15_001);
  let state = await h.req('GET', '/state', { token: me.token });
  assert.equal(state.data.match.phase, 'ROOM_SETUP');

  // Хост — либо человек, либо бот.
  if (state.data.match.me?.isHost) {
    state = await h.req('POST', `/matches/${matchId}/room`, { token: me.token, body: { code: 'CLUTCH-4242' } });
  } else {
    h.advance(2000);
    state = await h.req('GET', '/state', { token: me.token });
  }
  assert.equal(state.data.match.phase, 'IN_PROGRESS');
  assert.ok(state.data.match.roomCode);

  const draw = await h.req('POST', `/matches/${matchId}/result`, {
    token: me.token,
    body: { won: true, ourScore: 4, theirScore: 4 },
  });
  assert.equal(draw.status, 400, 'ничья запрещена');

  const win = await h.req('POST', `/matches/${matchId}/result`, {
    token: me.token,
    body: { won: true, ourScore: 5, theirScore: 3 },
  });
  assert.equal(win.status, 200, JSON.stringify(win.data));
  assert.equal(win.data.match.phase, 'RESULT_PENDING');

  // Бот подтверждает результат человека.
  h.advance(2000);
  const done = await h.req('GET', '/state', { token: me.token });
  assert.equal(done.data.match.phase, 'COMPLETED');
  const elo = await h.req('GET', '/me', { token: me.token });
  assert.equal(elo.data.elo1, 1015);

  await h.stop();
});

test('ELO floor: поражение на 110 ELO не опускает рейтинг ниже 100', async () => {
  const h = await harness();
  const me = await h.login('floorguy');
  await h.req('POST', '/dev/elo', { token: me.token, body: { mode: '1v1', value: 110 } });
  const demo = await h.req('POST', '/dev/demo/search', { token: me.token, body: { mode: '1v1', bots: 1 } });
  const matchId: string = demo.data.match.id;
  h.advance(1000);
  await h.req('POST', `/matches/${matchId}/accept`, { token: me.token });
  h.advance(15_001);
  h.advance(15_001);
  let state = await h.req('GET', '/state', { token: me.token });
  if (state.data.match.me?.isHost) {
    state = await h.req('POST', `/matches/${matchId}/room`, { token: me.token, body: { code: 'CLUTCH-5555' } });
  } else {
    h.advance(2000);
    state = await h.req('GET', '/state', { token: me.token });
  }
  await h.req('POST', `/matches/${matchId}/result`, {
    token: me.token,
    body: { won: false, ourScore: 0, theirScore: 5 },
  });
  h.advance(2000);
  const done = await h.req('GET', '/state', { token: me.token });
  assert.equal(done.data.match.phase, 'COMPLETED');
  assert.equal(done.data.match.outcome.floorProtection, true);
  const elo = await h.req('GET', '/me', { token: me.token });
  assert.equal(elo.data.elo1, 100);
  // BEST ELO не уменьшается даже при ADMIN ADJUSTMENT и поражениях.
  assert.equal(elo.data.bestElo1, 800);

  await h.stop();
});

test('Вход: запрос, подтверждение в боте и выпуск сессии', async () => {
  const h = await harness();
  const link = await h.req('POST', '/auth/link/request', { body: {} });
  assert.equal(link.status, 200);
  assert.match(link.data.code, /^\d{2}$/);

  const pending = await h.req('POST', '/auth/link/poll', { body: { loginId: link.data.loginId } });
  assert.equal(pending.data.status, 'pending');

  await h.req('POST', '/dev/bot/text', {
    body: { telegramId: '555000111', text: `/start login_${link.data.loginId}` },
  });
  const outbox = await h.req('GET', `/dev/outbox?limit=20`, {});
  const prompt = outbox.data.messages.find((m: { kind: string }) => m.kind === 'login');
  assert.ok(prompt, 'бот должен прислать запрос на подтверждение');
  assert.equal(prompt.buttons[0].length, 2);

  await h.req('POST', '/dev/bot/press', { body: { messageId: prompt.id, index: 0 } });

  const done = await h.req('POST', '/auth/link/poll', { body: { loginId: link.data.loginId } });
  assert.equal(done.data.status, 'ok');
  assert.ok(done.data.token);

  const me = await h.req('GET', '/me', { token: done.data.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.telegramId, '555000111');

  await h.stop();
});

test('Админ может разрешить спорный матч', async () => {
  const h = await harness();
  const players: { token: string; id: string }[] = [];
  for (let i = 0; i < 10; i++) players.push(await h.login(`dispute${i}`));
  for (const player of players) {
    await h.req('POST', '/matchmaking/search', { token: player.token, body: { mode: '5v5' } });
  }
  const state = await h.req('GET', '/state', { token: players[0].token });
  const matchId: string = state.data.match.id;
  for (const player of players) await h.req('POST', `/matches/${matchId}/accept`, { token: player.token });
  h.advance(15_001);
  h.advance(15_001);
  h.advance(15_001);
  const room = await h.req('GET', '/state', { token: players[0].token });
  const byId = new Map(players.map((p) => [p.id, p.token]));
  await h.req('POST', `/matches/${matchId}/room`, {
    token: byId.get(room.data.match.hostUserId),
    body: { code: 'CLUTCH-9090' },
  });
  const map = room.data.match.map;
  assert.ok(map);

  const ctCaptain = room.data.match.sides.ct.find((p: { isCaptain: boolean }) => p.isCaptain);
  const tCaptain = room.data.match.sides.t.find((p: { isCaptain: boolean }) => p.isCaptain);
  // Результаты не совпали → DISPUTED.
  await h.req('POST', `/matches/${matchId}/result`, {
    token: byId.get(ctCaptain.userId),
    body: { won: true, ourScore: 9, theirScore: 3 },
  });
  await h.req('POST', `/matches/${matchId}/result`, {
    token: byId.get(tCaptain.userId),
    body: { won: true, ourScore: 9, theirScore: 5 },
  });
  const disputed = await h.req('GET', '/state', { token: players[0].token });
  assert.equal(disputed.data.match.phase, 'DISPUTED');

  const noKey = await h.req('POST', `/admin/matches/${matchId}/resolve`, {
    body: { ctScore: 9, tScore: 5, reason: 'Скриншоты' },
  });
  assert.equal(noKey.status, 401, 'без ключа и сессии админ-маршрут недоступен');

  const resolved = await h.req('POST', `/admin/matches/${matchId}/resolve`, {
    admin: true,
    body: { ctScore: 9, tScore: 5, reason: 'Скриншоты' },
  });
  assert.equal(resolved.status, 200);
  const done = await h.req('GET', '/state', { token: players[0].token });
  assert.equal(done.data.match.phase, 'COMPLETED');
  assert.equal(done.data.match.outcome.winner, 'ct');

  await h.stop();
});
