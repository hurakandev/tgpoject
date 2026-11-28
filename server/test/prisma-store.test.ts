import assert from 'node:assert/strict';
import test from 'node:test';
import { PrismaStore } from '../src/store/prisma-store';
import { emptyDb, type Db } from '../src/types';

/** Простейший in-memory двойник Prisma-клиента. */
function fakeClient() {
  const tables = new Map<string, Map<string, any>>();
  const writes = { upsert: 0, deleteMany: 0, transactions: 0 };

  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, new Map());
    return tables.get(name)!;
  };

  const delegate = (name: string) => ({
    findMany: async () => [...table(name).values()].map((row) => ({ ...row })),
    upsert: ({ where, create }: { where: { id: string }; create: any }) => {
      writes.upsert += 1;
      return { kind: 'upsert', name, id: where.id, create };
    },
    deleteMany: ({ where }: { where: { id: string } }) => {
      writes.deleteMany += 1;
      return { kind: 'delete', name, id: where.id };
    },
  });

  const models = [
    'user',
    'session',
    'loginLink',
    'queueEntry',
    'match',
    'botMessage',
    'friendRequest',
    'friendship',
    'directMessage',
    'karmaRating',
    'upload',
    'tournament',
    'tournamentEntry',
    'tournamentMatch',
    'sanction',
    'auditLogEntry',
  ];

  const client: any = {
    $transaction: async (operations: any[]) => {
      writes.transactions += 1;
      for (const operation of operations) {
        if (operation.kind === 'upsert') table(operation.name).set(operation.id, operation.create);
        if (operation.kind === 'delete') table(operation.name).delete(operation.id);
      }
    },
    $disconnect: async () => undefined,
    __tables: tables,
    __writes: writes,
  };
  for (const model of models) client[model] = delegate(model);
  return client;
}

function row(overrides: Record<string, unknown>) {
  return {
    telegramId: null,
    username: null,
    cfProfileId: null,
    elo5: 800,
    elo1: 800,
    bestElo5: 800,
    bestElo1: 800,
    role: 'PLAYER',
    createdAt: 1n,
    lastSeenAt: 1n,
    isBot: false,
    stats: { '5v5': { played: 0, wins: 0, losses: 0 }, '1v1': { played: 0, wins: 0, losses: 0 } },
    cooldownUntil: 0n,
    acceptMisses: [],
    karma: { value: 0, count: 0, uniqueRaters: 0, category: 'NEW', low: false },
    ...overrides,
  };
}

test('PrismaStore: загрузка из MySQL-строк и построчная синхронизация изменений', async () => {
  const client = fakeClient();
  client.__tables.set('user', new Map([['u1', row({ id: 'u1', nickname: 'existing', elo5: 900 })]]));
  client.__tables.set('session', new Map([['s1', { id: 's1', tokenHash: 'hash', userId: 'u1', createdAt: 5n, expiresAt: 9n }]]));

  const store = new PrismaStore({
    url: 'mysql://clutch:clutch@127.0.0.1:3306/clutch',
    clientFactory: async () => client,
  });

  await store.init();
  assert.equal(store.driver, 'mysql');
  assert.equal(store.data.users.length, 1);
  assert.equal(store.data.users[0].nickname, 'existing');
  assert.equal(store.data.users[0].elo5, 900);
  assert.equal(store.data.sessions[0].expiresAt, 9, 'BigInt превращается в number');
  assert.equal(store.data.matches.length, 0);

  // Ничего не меняли — запись не выполняется.
  await store.sync();
  assert.equal(client.__writes.upsert, 0);
  assert.equal(client.__writes.transactions, 0);

  // Меняем игрока, добавляем матч и удаляем сессию.
  store.data.users[0].elo5 = 950;
  store.data.users[0].karma = { value: 4.6, count: 3, uniqueRaters: 3, category: 'EXCELLENT', low: false };
  (store.data as Db).matches.push({
    id: 'm1',
    mode: '5v5',
    phase: 'ACCEPTING',
    createdAt: 10,
    phaseStartedAt: 10,
    phaseEndsAt: 20,
    players: [],
    maps: ['Harbor'],
    bans: [],
    pickedMap: null,
    hostUserId: 'u1',
    hostAttempt: 0,
    roomCode: null,
    roomCodeHistory: [],
    submissions: [],
    outcome: null,
    chat: [],
    watchdogWarned: false,
    cancelReason: null,
    adminNote: null,
    parties: [],
    botPlan: null,
  });
  store.data.sessions = [];

  await store.sync();
  assert.equal(client.__writes.upsert, 2, 'обновлён игрок и вставлен матч');
  assert.equal(client.__writes.deleteMany, 1, 'сессия удалена');
  assert.equal(client.__tables.get('user')!.get('u1').elo5, 950);
  assert.equal(client.__tables.get('match')!.get('m1').phase, 'ACCEPTING');
  assert.equal(client.__tables.get('session')!.has('s1'), false);
  assert.equal(client.__tables.get('match')!.get('m1').phaseEndsAt, 20n, 'число записано как BigInt');

  // Повторная синхронизация без изменений — снова ничего не пишем.
  const before = client.__writes.upsert;
  await store.sync();
  assert.equal(client.__writes.upsert, before);

  await store.close();
});

test('PrismaStore: touch() откладывает синхронизацию, flush() применяет сразу', async () => {
  const client = fakeClient();
  const store = new PrismaStore({
    url: 'mysql://clutch:clutch@127.0.0.1:3306/clutch',
    clientFactory: async () => client,
    debounceMs: 5,
  });
  await store.init();
  store.data.friendRequests.push({
    id: 'fr1',
    fromUserId: 'a',
    toUserId: 'b',
    status: 'PENDING',
    createdAt: 1,
    decidedAt: null,
  });
  store.touch();
  await store.flush();
  assert.equal(client.__tables.get('friendRequest')!.get('fr1').status, 'PENDING');
  await store.close();
});

test('emptyDb содержит все коллекции схемы', () => {
  const db = emptyDb();
  const expected = [
    'users',
    'sessions',
    'loginLinks',
    'queue',
    'matches',
    'outbox',
    'friendRequests',
    'friendships',
    'directMessages',
    'karmaRatings',
    'uploads',
    'tournaments',
    'tournamentEntries',
    'tournamentMatches',
    'sanctions',
    'auditLog',
  ];
  for (const key of expected) {
    assert.ok(Array.isArray((db as unknown as Record<string, unknown>)[key]), `${key} должен быть массивом`);
  }
});
