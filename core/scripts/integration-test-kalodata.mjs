// Run after pnpm build: node --test scripts/integration-test-kalodata.mjs
// Set KALODATA_TEST_DATABASE_URL to a migrated, disposable PostgreSQL database
// to also run the tracked-Creator integration tests.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Global, Module, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { JwtVerifyModule } from '../dist/common/auth/jwt-verify.module.js';
import { AllExceptionsFilter } from '../dist/common/filters/all-exceptions.filter.js';
import { PrismaService } from '../dist/common/prisma/prisma.service.js';
import { KalodataModule } from '../dist/features/kalodata/kalodata.module.js';
import { KalodataService } from '../dist/features/kalodata/kalodata.service.js';
import { TrackedCreatorsSync } from '../dist/features/kalodata/tracked-creators.sync.js';

const upstreamUrl = 'https://www.kalodata.com/openapi/v1/tiktok/creator/detail';
const creatorId = '7153432386608251946';
const apiKey = 'test-kalodata-key';
const issuer = 'https://issuer.test';
const audience = 'jsw-test';
const databaseUrl = process.env.KALODATA_TEST_DATABASE_URL;
const creator = {
  creator_id: creatorId,
  creator_nickname: 'BASED',
  creator_handle: '@based',
  creator_region: 'us',
  creator_contact_email: '',
  creator_contact_tiktok: 'based',
  revenue: 579281.32,
  sales_volumn: 18075,
  creator_followers: '4600000',
  revenue_trend: null,
  top3_product_ids: null,
};
const success = () => Response.json({ success: true, data: creator });
const originalFetch = globalThis.fetch;
const config = new ConfigService();
const defaults = {
  creator_id: creatorId,
  region: 'TH',
  language: 'th-TH',
  currency: 'THB',
  date_range: 'last7Day',
};

let app;
let jwks;
let token;
let adminToken;
let prisma;
let calls;
let respond;

before(async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const publicJwk = await exportJWK(publicKey);
  jwks = createServer((_, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ keys: [{ ...publicJwk, kid: 'test' }] }));
  });
  jwks.listen(0, '127.0.0.1');
  await once(jwks, 'listening');

  config.set('AUTH_JWKS_URL', `http://127.0.0.1:${jwks.address().port}`);
  config.set('AUTH_JWT_ISSUER', issuer);
  config.set('AUTH_AUDIENCE', audience);
  config.set('KALODATA_API_KEY', apiKey);
  const sign = (email) =>
    new SignJWT({ email })
      .setProtectedHeader({ alg: 'RS256', kid: 'test' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime('5m')
      .sign(privateKey);
  token = await sign('user@example.test');
  adminToken = await sign('kalodata-admin@example.test');
  app = await startApp();
});

async function startApp(database) {
  class TestDependencies {}
  Global()(TestDependencies);
  Module({
    providers: [
      { provide: ConfigService, useValue: config },
      {
        provide: PrismaService,
        useValue: database ?? {
          kalodataTrackedCreator: { findMany: async () => [] },
        },
      },
    ],
    exports: [ConfigService, PrismaService],
  })(TestDependencies);
  class TestAppModule {}
  Module({ imports: [TestDependencies, JwtVerifyModule, KalodataModule] })(
    TestAppModule,
  );
  const testApp = await NestFactory.create(TestAppModule, { logger: false });
  testApp.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  testApp.useGlobalFilters(new AllExceptionsFilter());
  await testApp.listen(0, '127.0.0.1');
  return testApp;
}

after(async () => {
  await app?.close();
  await prisma?.$disconnect();
  if (jwks?.listening) {
    await new Promise((resolve, reject) => {
      jwks.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

function mockKalodata(t) {
  calls = [];
  respond = success;
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (url !== upstreamUrl) return originalFetch(url, init);
    calls.push(init);
    return Promise.resolve().then(() => respond(init));
  });
}

async function detail(body, bearer = token) {
  return request('/kalodata/creators/detail', 'POST', bearer, body);
}

async function request(path, method, bearer, body) {
  const response = await originalFetch(`${await app.getUrl()}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: response.status === 204 ? null : await response.json(),
  };
}

test('requires a valid JWT before calling Kalodata', async (t) => {
  mockKalodata(t);
  assert.equal((await detail(defaults, null)).status, 401);
  assert.equal((await detail(defaults, 'invalid')).status, 401);
  assert.equal(calls.length, 0);
});

test('sends Thai defaults and returns all upstream data with original types', async (t) => {
  mockKalodata(t);
  assert.deepEqual(await detail({ creator_id: creatorId }), {
    status: 200,
    body: creator,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['secret-key'], apiKey);
  assert.deepEqual(JSON.parse(calls[0].body), defaults);
});

test('passes overrides and optional fields through for all supported date formats', async (t) => {
  mockKalodata(t);
  const overrides = {
    ...defaults,
    region: 'US',
    language: 'en-US',
    currency: 'USD',
    category_ids: [700645, 223],
    shop_id: '7495634116320922282',
    need_extra: false,
  };
  for (const date_range of ['last365Day', '2024-02', '2024-02-29~2024-03-01']) {
    const body = { ...overrides, date_range };
    assert.equal((await detail(body)).status, 200);
    assert.deepEqual(JSON.parse(calls.at(-1).body), body);
  }
});

test('rejects invalid input without using upstream quota', async (t) => {
  mockKalodata(t);
  for (const body of [
    {},
    [],
    { ...defaults, creator_id: 1234 },
    { ...defaults, creator_id: '@based' },
    { ...defaults, region: 'XX' },
    { ...defaults, language: 'th' },
    { ...defaults, currency: null },
    { ...defaults, date_range: 'last2Day' },
    { ...defaults, date_range: '2026-13' },
    { ...defaults, date_range: '2026-02-29~2026-03-01' },
    { ...defaults, date_range: '2026-12-01~2026-11-01' },
    { ...defaults, category_ids: [1.5] },
    { ...defaults, shop_id: 1234 },
    { ...defaults, need_extra: 'false' },
    { ...defaults, extra: true },
  ]) {
    const result = await detail(body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(result.body.statusCode, 400);
  }
  assert.equal(calls.length, 0);
});

test('returns 503 without calling upstream if the key is missing', async (t) => {
  mockKalodata(t);
  const getConfig = config.get.bind(config);
  t.mock.method(config, 'get', (key) =>
    key === 'KALODATA_API_KEY' ? undefined : getConfig(key),
  );
  assert.equal((await detail(defaults)).status, 503);
  assert.equal(calls.length, 0);
});

test('maps upstream errors without exposing the API key or response body', async (t) => {
  mockKalodata(t);
  for (const [status, response] of [
    [429, () => new Response(apiKey, { status: 429 })],
    [502, () => new Response(apiKey, { status: 503 })],
    [502, () => Response.json({ success: false, data: null, message: apiKey })],
    [502, () => Response.json({ success: true, data: [] })],
    [502, () => new Response(apiKey)],
    [
      502,
      () => {
        throw new TypeError(apiKey);
      },
    ],
  ]) {
    respond = response;
    const result = await detail(defaults);
    assert.equal(result.status, status);
    assert.equal(result.body.statusCode, status);
    assert.equal(JSON.stringify(result.body).includes(apiKey), false);
  }
  assert.equal(calls.length, 6);
});

test('applies the ten-second timeout through response body reads', async (t) => {
  mockKalodata(t);
  const originalTimeout = AbortSignal.timeout;
  const timeout = t.mock.method(AbortSignal, 'timeout', () =>
    originalTimeout(20),
  );
  respond = ({ signal }) =>
    new Response(
      new ReadableStream({
        start(controller) {
          signal.addEventListener(
            'abort',
            () => controller.error(signal.reason),
            { once: true },
          );
        },
      }),
    );
  assert.equal((await detail(defaults)).status, 504);
  assert.deepEqual(timeout.mock.calls[0].arguments, [10_000]);
});

test('rejects outbound call 501 and releases capacity as the window slides', async (t) => {
  mockKalodata(t);
  let now = 1_000;
  t.mock.method(performance, 'now', () => now);
  const service = new KalodataService(config);
  await service.getCreatorDetail(defaults);
  now += 500;
  await Promise.all(
    Array.from({ length: 499 }, () => service.getCreatorDetail(defaults)),
  );
  now = 10_999;
  await assert.rejects(
    service.getCreatorDetail(defaults),
    (error) => error.getStatus() === 429,
  );
  assert.equal(calls.length, 500);

  now = 11_000;
  await service.getCreatorDetail(defaults);
  await assert.rejects(
    service.getCreatorDetail(defaults),
    (error) => error.getStatus() === 429,
  );
  assert.equal(calls.length, 501);
});

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (await predicate()) return;
    await delay(10);
  }
  assert.fail('Timed out waiting for the sync round');
}

test('the upstream avatar proxy is no longer available', async t => {
  mockKalodata(t);
  assert.equal((await request('/kalodata/creators/avatar-images', 'POST', token, { creator_ids: ['1'] })).status, 404);
  assert.equal(calls.length, 0);
});
test('daily persisted snapshots, shared periods, roles, images and restart recovery', { skip: !databaseUrl }, async t => {
  await app.close();
  prisma = new PrismaService(new ConfigService({ DATABASE_URL: databaseUrl }));
  assert.equal(await prisma.kalodataTrackedCreator.count(), 0, 'Use an empty disposable test database');
  t.after(async () => {
    await app.close();
    app = undefined;
    await prisma.kalodataTrackedCreator.deleteMany();
    await prisma.kalodataSettings.deleteMany();
    await prisma.kalodataSyncRun.deleteMany();
    await prisma.user.deleteMany({ where: { email: { in: ['user@example.test', 'kalodata-admin@example.test'] } } });
  });
  let avatarCalls = 0;

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1h8AAAAASUVORK5CYII=', 'base64');
  mockKalodata(t);
  const detailFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, init) => {
    if (String(url).includes('creator/avatar-images') || String(url).startsWith('https://openapi-img.kalodata.com/')) {
      avatarCalls++;
      throw new Error('Unexpected upstream avatar request');
    }
    return detailFetch(url, init);
  });
  app = await startApp(prisma);
  await app.get(TrackedCreatorsSync).active;
  await prisma.user.create({ data: { email: 'kalodata-admin@example.test', fullName: 'Admin', role: 'admin' } });
  const path = '/kalodata/tracked-creators';
  const read = () => request(path, 'GET', token);
  const settings = () => request('/kalodata/settings', 'GET', token);
  const change = (date_range, revision, bearer = adminToken) => request('/kalodata/settings', 'PATCH', bearer, { date_range, revision });
  const mockData = init => {
    const input = JSON.parse(init.body);
    return Response.json({ success: true, data: { ...creator, creator_id: input.creator_id, revenue: Number(input.creator_id) * 100, sales_volumn: Number(input.creator_id), video_revenue: 50, live_revenue: 50, video_views: 100, live_views: 100 } });
  };
  respond = mockData;
  assert.equal((await request('/kalodata/settings', 'GET', null)).status, 401);
  assert.equal((await request(path, 'POST', token, { creator_id: '1' })).status, 403);
  assert.equal((await request(path, 'POST', adminToken, { creator_id: '1', region: 'US' })).status, 400);
  const ids = [];
  for (let i = 1; i <= 6; i++) {
    const added = await request(path, 'POST', adminToken, { creator_id: String(i) });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    ids.push(added.body.id);
    const input = JSON.parse(calls.at(-1).body);
    assert.equal(input.region, 'TH');
    assert.match(input.date_range, /^\d{4}-\d{2}-\d{2}~\d{4}-\d{2}-\d{2}$/);
  }
  assert.equal((await request(path, 'POST', adminToken, { creator_id: '1' })).status, 409);
  assert.equal(avatarCalls, 0, 'adding Creators uses no avatar credits');
  assert.equal(await prisma.kalodataAvatar.count(), 0);
  // Simulate an avatar already stored by the old automatic loader.
  await prisma.kalodataAvatar.create({ data: { creatorId: ids[0], bytes: new Uint8Array(png), mimeType: 'image/png', etag: '"legacy"' } });
  const beforeReads = [calls.length, avatarCalls];
  const list = await read();
  assert.equal(list.body.meta.total, 6);
  assert.equal(list.body.data[0].creator_id, '6');
  assert.equal(list.body.summary.currentCount, 6);
  assert.equal(list.body.data[0].ranking.rank, 1);
  assert.equal(list.body.summary.revenue.total, 2100);
  const firstPage = await request(`${path}?page=2&limit=1`, 'GET', token);
  assert.equal(firstPage.body.data[0].ranking.rank, 2);
  const imageUrl = `${await app.getUrl()}${path}/${ids[0]}/avatar`;
  assert.equal((await originalFetch(imageUrl)).status, 401);
  const image = await originalFetch(imageUrl, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(image.status, 200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  const cached = await originalFetch(imageUrl, { headers: { Authorization: `Bearer ${token}`, 'If-None-Match': image.headers.get('etag') } });
  assert.equal(cached.status, 304);
  assert.equal(image.headers.get('etag'), '"legacy"');
  const avatarUrl = id => imageUrl.replace(ids[0], id);
  const put = (url, bytes, bearer = adminToken, type = 'image/png') => {
    const body = new FormData();
    if (bytes) body.set('file', new Blob([bytes], { type }), 'photo.png');
    return originalFetch(url, { method: 'PUT', body, headers: bearer ? { Authorization: `Bearer ${bearer}` } : {} });
  };
  const get = url => originalFetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const remove = (url, bearer = adminToken) => originalFetch(url, { method: 'DELETE', headers: { Authorization: `Bearer ${bearer}` } });
  assert.equal((await put(imageUrl, png, null)).status, 401);
  assert.equal((await put(imageUrl, png, token)).status, 403);
  assert.equal((await remove(imageUrl, token)).status, 403);
  assert.equal((await put(imageUrl, null)).status, 400);
  assert.equal((await put(imageUrl, Buffer.from('<svg/>'))).status, 400);
  assert.equal((await put(imageUrl, Buffer.alloc(2 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await get(imageUrl)).headers.get('etag'), '"legacy"', 'invalid upload keeps previous image');
  assert.equal((await put(imageUrl, png, adminToken, 'application/octet-stream')).status, 200);
  const replacement = await get(imageUrl);
  assert.equal(replacement.headers.get('content-type'), 'image/png');
  assert.notEqual(replacement.headers.get('etag'), '"legacy"');
  assert.deepEqual(Buffer.from(await replacement.arrayBuffer()), png);
  assert.equal((await put(avatarUrl(ids[1]), png)).status, 200);
  assert.ok((await read()).body.data.find(row => row.id === ids[1]).avatarUpdatedAt);
  assert.equal((await remove(avatarUrl(ids[1]))).status, 204);
  assert.equal((await get(avatarUrl(ids[1]))).status, 404);
  assert.equal((await read()).body.data.find(row => row.id === ids[1]).avatarUpdatedAt, null);
  assert.deepEqual([calls.length, avatarCalls], beforeReads);
  let s = (await settings()).body;
  assert.ok(Math.abs(s.estimates.monthlyCredits - 18.6) < 0.001);
  assert.equal((await change('last30Day', s.revision, token)).status, 403);
  assert.equal((await change('2026-02-30~2026-03-01', s.revision)).status, 400);
  assert.equal((await change('last7Day', s.revision)).body.runId, null);
  assert.equal(calls.length, beforeReads[0]);
  assert.equal((await request(`${path}/${ids[0]}`, 'PATCH', adminToken, { date_range: 'last30Day' })).status, 400);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  respond = async init => { await gate; return JSON.parse(init.body).creator_id === '1' ? Response.json({ success: false }) : mockData(init); };
  const changed = await change('last30Day', s.revision);
  assert.equal(changed.status, 202);
  await waitFor(() => calls.length >= beforeReads[0] + 6);
  assert.equal((await change('last90Day', s.revision)).status, 409);
  assert.equal((await request(`${path}/${ids[5]}`, 'DELETE', token)).status, 403);
  assert.equal((await request(`${path}/${ids[5]}`, 'DELETE', adminToken)).status, 204);
  assert.equal((await read()).body.summary.currentCount, 5, 'old snapshot stays visible while staging');
  release();
  await app.get(TrackedCreatorsSync).active;
  const partial = (await read()).body;
  assert.equal(partial.summary.currentCount, 4);
  assert.equal(partial.summary.staleCount, 1);
  assert.equal(partial.data.find(r => r.creator_id === '1').data.revenue, 100);
  assert.equal(partial.data.find(r => r.creator_id === '1').date_range, 'last7Day');
  assert.equal(avatarCalls, beforeReads[1], 'period changes do not refresh pictures');
  assert.equal((await request(`/kalodata/sync-runs/${changed.body.runId}`, 'GET', token)).body.status, 'partial');
  assert.equal((await request('/kalodata/sync-runs/00000000-0000-0000-0000-000000000000', 'GET', token)).status, 404);
  respond = mockData;
  s = (await settings()).body;
  assert.equal((await change('2026-10', s.revision)).status, 202);
  await app.get(TrackedCreatorsSync).active;
  assert.equal((await read()).body.summary.currentCount, 5);
  s = (await settings()).body;
  assert.equal((await change('2026-10-01~2026-10-15', s.revision)).status, 202);
  await app.get(TrackedCreatorsSync).active;
  const beforeRestart = [calls.length, avatarCalls];
  await app.close();
  app = await startApp(prisma);
  await app.get(TrackedCreatorsSync).active;
  assert.deepEqual([calls.length, avatarCalls], beforeRestart);
  assert.equal((await read()).body.meta.total, 5);
  assert.equal(await prisma.kalodataAvatar.count(), 1);
  assert.deepEqual(Buffer.from((await prisma.kalodataAvatar.findUnique({ where: { creatorId: ids[0] } })).bytes), png);
  const tomorrow = new Date(Date.now() + 86_400_000);
  await app.get(TrackedCreatorsSync).tick(tomorrow);
  assert.equal(avatarCalls, 0, 'daily refresh uses no avatar credits');
  const afterDaily = calls.length;
  await app.get(TrackedCreatorsSync).tick(tomorrow);
  assert.equal(calls.length, afterDaily);
  // More than one worker batch: insufficient credit stops later batches.
  for (let i = 7; i < 22; i++) await prisma.kalodataTrackedCreator.create({ data: { creatorId: String(i), region: 'US', language: 'en-US', currency: 'USD', dateRange: 'last7Day', data: creator, lastSyncedAt: new Date() } });
  respond = () => Response.json({ success: false, code: '2016', message: 'upstream private text' });
  s = (await settings()).body;
  const beforeCredit = calls.length;
  const creditRun = await change('last90Day', s.revision);
  await app.get(TrackedCreatorsSync).active;
  assert.ok(calls.length - beforeCredit <= 10);
  assert.equal((await request(`/kalodata/sync-runs/${creditRun.body.runId}`, 'GET', token)).body.error, 'KALODATA_INSUFFICIENT_CREDIT');
  assert.equal((await read()).body.summary.currentCount, 0);
  // Simulate a process that persisted a run but died before fetching anything.
  s = (await settings()).body;
  const interrupted = await app.get(TrackedCreatorsSync).createRun('period', 'lastDay', s.revision);
  const beforeRecovery = calls.length;
  await app.close();
  app = await startApp(prisma);
  await app.get(TrackedCreatorsSync).active;
  assert.equal(calls.length, beforeRecovery);
  assert.equal((await request(`/kalodata/sync-runs/${interrupted.id}`, 'GET', token)).body.error, 'Interrupted by restart');
});
