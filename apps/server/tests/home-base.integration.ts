import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MongoClient } from 'mongodb';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { homeBasePlot, type Account, type AccountLogin, type Character, type HomeBaseView, type InventoryView } from '@game/core';
import { AppModule } from '../src/app.module';
import { ValidationFilter } from '../src/shared/http/validation.filter';
import { verifyHomeBase, verifySeasonalHomeBase } from './helpers/home-base-infrastructure';
import { verifyHomeBaseExpedition } from './helpers/home-base-expedition-infrastructure';

test('personal and group base commands, scenes, and inventories survive a server restart', { timeout: 90000 }, async () => {
  const name = `game_home_base_${randomUUID().replaceAll('-', '')}`;
  const postgres = process.env.TEST_POSTGRES_URL ?? 'postgres://game:game@127.0.0.1:5432/game';
  const mongoUrl = process.env.TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27017';
  const redis = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379';
  const isolated = new URL(postgres);
  isolated.pathname = '/' + name;
  const admin = new Pool({ connectionString: postgres });
  const mongo = new MongoClient(mongoUrl);
  const old = { POSTGRES_URL: process.env.POSTGRES_URL, MONGO_URL: process.env.MONGO_URL, MONGO_DB: process.env.MONGO_DB,
    REDIS_URL: process.env.REDIS_URL, REDIS_NAMESPACE: process.env.REDIS_NAMESPACE };
  let created = false, app: INestApplication | undefined, origin = '', authToken = '';

  async function start() {
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ValidationFilter());
    await app.listen(0, '127.0.0.1');
    origin = await app.getUrl();
    return app;
  }

  async function request<T>(path: string, body?: object, status = body ? 201 : 200, method = body ? 'POST' : 'GET', token = authToken): Promise<T> {
    const response = await fetch(`${origin}/api/v1${path}`, { method, headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
    }, body: body && JSON.stringify(body) });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    if (path.includes('/home-base') && data && 'serverTime' in data) {
      assert.ok(data.serverTime > 0);
      delete data.serverTime;
    }
    return data as T;
  }

  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
    Object.assign(process.env, {
      POSTGRES_URL: isolated.toString(), MONGO_URL: mongoUrl, MONGO_DB: name, REDIS_URL: redis, REDIS_NAMESPACE: name,
    });
    const server = await start();
    const [owner, outsider] = await request<Account[]>('/accounts');
    authToken = (await request<AccountLogin>('/identity/session', { accountId: owner.id })).token;
    const seasonalHero = await request<Character>('/characters', { name: 'Строитель сезонной базы' });
    const verifySeasonalRestart = await verifySeasonalHomeBase(server, request, seasonalHero.id, mongo.db(name));
    const hero = await request<Character>('/characters', { name: 'Строитель базы' });
    const saved = await verifyHomeBase(server, request, hero.id, origin, authToken);
    const outsideToken = (await request<AccountLogin>('/identity/session', { accountId: outsider.id })).token;
    const foreign = await fetch(`${origin}/api/v1${saved.path}`, { headers: { Authorization: `Bearer ${outsideToken}` } });
    assert.equal(foreign.status, 403);
    const withToken = (token: string) => <T>(path: string, body?: object, status?: number) => request<T>(path, body, status, undefined, token);
    const leaderToken = (await request<AccountLogin>('/identity/session', { accountId: owner.id })).token;
    const leaderRequest = withToken(leaderToken), guestRequest = withToken(outsideToken);
    const [leaderHero, guestHero] = await Promise.all([
      leaderRequest<Character>('/characters', { name: 'Лидер группового участка' }),
      guestRequest<Character>('/characters', { name: 'Гость группового участка' }),
    ]);
    await leaderRequest('/identity/session/character', { characterId: leaderHero.id });
    await guestRequest('/identity/session/character', { characterId: guestHero.id });
    const verifyExpeditionRestart = await verifyHomeBaseExpedition(server,
      { request: leaderRequest, hero: leaderHero, account: owner }, { request: guestRequest, hero: guestHero, account: outsider });

    await server.close();
    app = undefined;
    await start();
    assert.deepEqual(await request<HomeBaseView>(saved.path), saved.snapshot);
    const inventory = await request<InventoryView>(saved.invPath);
    assert.equal(inventory.items.find(item => item.id === saved.storedItemId)?.inventoryId, saved.chestId);
    const [ground] = saved.snapshot.drops;
    await request(saved.path + '/actions', { operationId: randomUUID(), expectedRevision: saved.snapshot.revision,
      action: { type: 'pickup', dropId: ground.id, position: ground.position, player: homeBasePlot.spawn } });
    const restored = await request<InventoryView>(saved.invPath);
    assert.deepEqual(restored.items.find(item => item.id === saved.droppedItem.id), saved.droppedItem);
    await verifySeasonalRestart();
    await verifyExpeditionRestart();
  } finally {
    await app?.close();
    if (created) {
      await mongo.db(name).dropDatabase();
      await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
      const cache = new Redis(redis, { maxRetriesPerRequest: 1 });
      try {
        const keys = await cache.keys(`${name}:*`);
        if (keys.length) await cache.del(...keys);
      } finally { cache.disconnect(); }
    }
    await mongo.close();
    await admin.end();
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
