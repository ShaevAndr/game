import { defaultWorldMapId, worldMapCatalogSchema, worldVoxel, type WorldMapEntry, type WorldMapView } from '@game/core';
import { ContentService } from '../src/modules/content/application/content.service';
import { UnitOfWork as MainTransactions } from '../src/shared/application/unit-of-work';
import { CharactersService } from '../src/modules/characters/application/characters.service';
import { WorldCargoService } from '../src/modules/world-cargo/application/world-cargo.service';
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import { MongoClient } from 'mongodb';
import Redis from 'ioredis';
import { removeTestQueues } from '@game/messaging/testing';
import { writeWorldBlock, type Account, type AccountLogin, type Character, type PartyState, type WorldCommandResult, type WorldExpeditionView, type Battle, type InventoryView } from '@game/core';
import { AppModule } from '../src/app.module';
import { ValidationFilter } from '../src/shared/http/validation.filter';
import { Database } from '../src/infrastructure/database/database.service';
import { saveWorldMapCatalog } from '../src/infrastructure/database/seeds/world-maps';
import { InventoryService } from '../src/modules/inventory/application/inventory.service';
import { WorldRemote } from '../src/modules/world-gateway/ports/world-remote';
import { WorldGatewayService } from '../src/modules/world-gateway/application/world-gateway.service';
import { WorldAppModule } from '../../world/src/app.module';
import { WorldRepository } from '../../world/src/modules/expeditions/ports/world.repository';
import { UnitOfWork as WorldTransactions } from '../../world/src/shared/application/unit-of-work';
import { ValidationFilter as WorldValidationFilter } from '../../world/src/shared/http/validation.filter';

test('main server admits world commands against current parties and canonical reserved inventory', { timeout: 120000 }, async t => {
  const suffix = randomUUID().replaceAll('-', ''), databaseName = `game_access_${suffix}`, mongoName = `game_access_${suffix}`, namespace = `access-${suffix}`;
  const adminUrl = process.env.TEST_POSTGRES_URL ?? 'postgres://game:game@127.0.0.1:5432/game';
  const mongoUrl = process.env.TEST_MONGO_URL ?? 'mongodb://127.0.0.1:27017', redisUrl = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379';
  const rabbitUrl = process.env.TEST_RABBITMQ_URL ?? 'amqp://game:game@127.0.0.1:5672', rabbitNamespace = `test-access-${suffix}`;
  const previous = Object.fromEntries(['POSTGRES_URL', 'MONGO_URL', 'MONGO_DB', 'REDIS_URL', 'REDIS_NAMESPACE', 'WORLD_POSTGRES_URL', 'WORLD_SERVICE_TOKEN', 'WORLD_URL', 'RABBITMQ_URL', 'RABBITMQ_NAMESPACE'].map(key => [key, process.env[key]]));
  const isolated = new URL(adminUrl); isolated.pathname = '/' + databaseName;
  const admin = new Pool({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
  let main: INestApplication | undefined, world: INestApplication | undefined, created = false;
  let mainUrl = '', worldUrl = '';
  async function mainApp() {
    const app = await NestFactory.create(AppModule, { logger: false });
    app.setGlobalPrefix('api/v1'); app.useGlobalFilters(new ValidationFilter());
    try { await app.listen(0, '127.0.0.1'); mainUrl = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`; return app; }
    catch (error) { await app.close(); throw error; }
  }
  async function call<T>(token: string, path: string, body?: unknown, expected = body === undefined ? 200 : 201, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
    if (body && typeof body === 'object' && 'action' in body && (body as { action: { type: string } }).action?.type === 'harvest') await new Promise(resolve => setTimeout(resolve, 300));
    const response = await fetch(mainUrl + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const value = await response.json(); assert.equal(response.status, expected, JSON.stringify(value)); return value as T;
  }
  const actors: { token: string; account: Account; hero: Character }[] = [];
  const worldId = randomUUID(), path = `/world/expeditions/${worldId}`;
  const state = (who = actors[0]) => call<WorldExpeditionView>(who.token, path);
  const parties = (who = actors[0]) => call<PartyState>(who.token, '/parties');
  const partyAction = async (who: typeof actors[number], action: unknown) => {
    const current = await parties(who);
    return call<{ invitationId?: string }>(who.token, '/parties/actions', { operationId: randomUUID(), expectedPartyId: current.party?.id ?? null,
      expectedRevision: current.party?.revision ?? 0, action });
  };
  const inventory = (who: typeof actors[number]) => call<InventoryView>(who.token, `/characters/${who.hero.id}/inventories`);
  const grant = async (who: typeof actors[number], itemId: string) => (await main!.get(InventoryService).receive(who.hero.id, itemId, 1, randomUUID())).itemIds[0];
  const makeMine = async (who: typeof actors[number], instanceId: string) => {
    const current = await state(who), p = current.location!.position!;
    return { operationId: randomUUID(), expectedRevision: current.revision,
      action: { type: 'harvest', position: current.region!.blocks.find(block => block.blockId !== 'bedrock' && block.position.x >= Math.floor(p.x) && block.position.x <= Math.floor(p.x) + 1 && block.position.z === Math.floor(p.z) && block.position.y === Math.floor(p.y) - 1)!.position, toolInstanceId: instanceId } };
  };
  const sealed = (who: typeof actors[number], characterId = who.hero.id) => call<{ id: string; cargo: unknown }[]>(who.token, `${path}/manifests?characterId=${characterId}`);
  try {
    await admin.query(`CREATE DATABASE "${databaseName}"`); created = true;
    Object.assign(process.env, { POSTGRES_URL: isolated.toString(), WORLD_POSTGRES_URL: isolated.toString(), MONGO_URL: mongoUrl, MONGO_DB: mongoName,
      REDIS_URL: redisUrl, REDIS_NAMESPACE: namespace, WORLD_SERVICE_TOKEN: randomBytes(32).toString('hex'), WORLD_URL: '',
      RABBITMQ_URL: rabbitUrl, RABBITMQ_NAMESPACE: rabbitNamespace });
    main = await mainApp();
    world = await NestFactory.create(WorldAppModule, { logger: false }); world.setGlobalPrefix('api/v1'); world.useGlobalFilters(new WorldValidationFilter());
    await world.listen(0, '127.0.0.1'); worldUrl = `http://127.0.0.1:${world.getHttpServer().address().port}`; process.env.WORLD_URL = worldUrl;
    async function addActor(name: string) {
      const account = await call<Account>('', '/accounts', { name: `${name} ${suffix.slice(0, 8)}` });
      const login = await call<AccountLogin>('', '/identity/session', { accountId: account.id });
      const hero = await call<Character>(login.token, '/characters', { name });
      await call(login.token, '/identity/session/character', { characterId: hero.id });
      const content = await main!.get(ContentService).get(true);
      await main!.get(MainTransactions).run(context => main!.get(CharactersService).update(hero.id, content, value => { value.baseAttributes = { ...value.baseAttributes, strength: 100 }; }, context));
      const actor = { account, hero, token: login.token };
      actors.push(actor);
      return actor;
    }
    await addActor('Лидер');
    await addActor('Спутник');
    const [a, b] = actors;
    const aShovel = await grant(a, 'digging-shovel'), bShovel = await grant(b, 'digging-shovel');
    const axes = [await grant(a, 'woodcutting-axe'), await grant(a, 'copper-axe')];
    await t.test('session-derived solo party, leader admission and joining the same expedition', async () => {
      await call('', '/world/expeditions', { worldId, operationId: randomUUID() }, 401);
      assert.deepEqual(await call(a.token, '/world/expeditions/current'), { worldId: null, state: null });
      assert.equal((await parties(a)).party, null);
      await call(a.token, '/world/expeditions', { worldId, operationId: randomUUID(), actor: {} }, 400);
      const start = { worldId, operationId: randomUUID() };
      const started = await call<WorldCommandResult>(a.token, '/world/expeditions', start);
      assert.deepEqual(await call(a.token, '/world/expeditions', start), started);
      assert.equal((await parties(a)).party!.members.length, 1);
      assert.deepEqual(await call(a.token, '/world/expeditions/current'), { worldId, state: 'active' });
      await call(a.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: 0, action: { type: 'enter' } });
      await call(b.token, path, undefined, 403);
      const invitation = await partyAction(a, { type: 'invite', targetPlayerId: b.account.id });
      await partyAction(b, { type: 'accept', invitationId: invitation.invitationId });
      assert.deepEqual(await call(b.token, '/world/expeditions/current'), { worldId, state: 'active' });
      const [leaderView, memberView] = await Promise.all([state(a), state(b)]);
      assert.deepEqual(leaderView.location, memberView.location);
      assert.equal(leaderView.dayClock?.startedAt, memberView.dayClock?.startedAt);
      assert.equal(leaderView.dayStartedAt, leaderView.dayClock?.startedAt);
      assert.ok(leaderView.dayClock && leaderView.dayClock.serverTime >= leaderView.dayClock.startedAt);
      await call(b.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: (await state(b)).revision, action: { type: 'leave' } }, 403);
    });

    await t.test('one encounter per creature, enforced by the server across concurrent requests and reloads', async () => {
      const initial = await state();
      await call(b.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: initial.revision, action: { type: 'idle' } }, 403);
      await call(a.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: initial.revision, action: { type: 'idle' }, movement: { usedAt: 0 } }, 400);
      const idle = { operationId: randomUUID(), expectedRevision: initial.revision, action: { type: 'idle' } };
      const tick = await call<WorldCommandResult>(a.token, `${path}/actions`, idle);
      assert.deepEqual(await call(a.token, `${path}/actions`, idle), tick);
      assert.deepEqual(tick.motion?.position, initial.location?.position);
      const request = { revision: tick.revision, kind: 'boar' };
      await call(a.token, `${path}/encounters`, request, 409);
      await world!.get(WorldTransactions).run(async context => {
        const repository = world!.get(WorldRepository), record = (await repository.load(worldId, context))!;
        const location = record.state.location!;
        location.monsters = [{ kind: 'boar', position: { ...location.position! }, chasing: false, contact: true }];
        const revision = record.state.revision++;
        await repository.save(record.state, revision, context);
      });
      request.revision = (await state()).revision;
      await call(b.token, `${path}/encounters`, request, 403);
      const start = () => call<{ id: string }>(a.token, `${path}/encounters`, request);
      const [first, second] = await Promise.all([start(), start()]);
      assert.equal(first.id, second.id);
      const battle = await call<Battle>(a.token, '/battles/' + first.id);
      assert.deepEqual(battle.fighters.filter(f => !f.npc).map(f => f.characterId), [a.hero.id]);
      assert.equal(battle.fighters.find(f => f.npc)?.name, 'Кабан');
      await call(a.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: request.revision, action: { type: 'leave' } }, 409);
      await call(a.token, '/battles/' + first.id + '/actions', { characterId: a.hero.id, version: battle.version, action: { type: 'surrender' } });
      assert.equal((await start()).id, first.id);
      assert.equal((await state(a)).healthBps, 2500);
      assert.equal((await state(b)).healthBps, 10000);
      assert.deepEqual((await state()).location?.position, initial.location?.position);
    });

    await t.test('a world encounter admits all six explicitly selected heroes once', async () => {
      const additional = [];
      for (let i = 1; i <= 4; i++) {
        const member = await addActor(`Союзник ${i}`);
        additional.push(member);
        const invitation = await partyAction(a, { type: 'invite', targetPlayerId: member.account.id });
        await partyAction(member, { type: 'accept', invitationId: invitation.invitationId });
      }
      await state(a); // Drain the new party roster before placing the fixture creature.
      await world!.get(WorldTransactions).run(async context => {
        const repository = world!.get(WorldRepository), record = (await repository.load(worldId, context))!;
        const location = record.state.location!;
        location.monsters = [{ kind: 'wolf', position: { ...location.position! }, chasing: true, contact: true }];
        const revision = record.state.revision++;
        await repository.save(record.state, revision, context);
      });
      const snapshot = await state();
      const participantIds = [a, b, ...additional].map(member => member.hero.id);
      const request = { kind: 'wolf', revision: snapshot.revision, partyRevision: snapshot.partyRevision, participantIds };
      const encounter = `${path}/encounters`;
      await call(a.token, encounter, { ...request, partyRevision: snapshot.partyRevision - 1 }, 409);
      await call(a.token, encounter, { ...request, participantIds: participantIds.slice(1) }, 403);
      await call(a.token, encounter, { ...request, participantIds: [...participantIds.slice(0, -1), randomUUID()] }, 403);
      await call(a.token, encounter, { ...request, participantIds: [a.hero.id, a.hero.id] }, 400);
      await call(b.token, encounter, request, 403);
      const [first, second] = await Promise.all([
        call<{ id: string }>(a.token, encounter, request),
        call<{ id: string }>(a.token, encounter, { ...request, participantIds: [...participantIds].reverse() }),
      ]);
      assert.equal(first.id, second.id);
      await call(a.token, encounter, { ...request, participantIds: [a.hero.id] }, 409);
      const room = '/battles/' + first.id;
      let battle = await call<Battle>(b.token, room);
      assert.deepEqual(battle.fighters.filter(f => !f.npc).map(f => f.characterId).sort(), [...participantIds].sort());
      assert.equal(battle.fighters.find(fighter => fighter.npc)?.stats.maxHp, 490);
      const leader = battle.fighters.find(fighter => fighter.characterId === a.hero.id)!;
      assert.ok(leader.hp <= Math.round(leader.stats.maxHp / 4), 'injuries from the previous encounter carry over');
      assert.equal((await state(b)).encounters?.find(row => row.active)?.id, battle.id);
      for (const member of [a, b, ...additional]) {
        const arena = await call<{ activeBattleId: string }>(member.token, '/battles/arena/' + member.hero.id);
        assert.equal(arena.activeBattleId, battle.id);
        battle = await call<Battle>(member.token, room + '/actions', { characterId: member.hero.id, version: battle.version, action: { type: 'surrender' } });
      }
      assert.equal(battle.status, 'finished');
      assert.deepEqual((await state(b)).location?.position, snapshot.location?.position);
      for (const member of additional) await partyAction(a, { type: 'kick', targetPlayerId: member.account.id });
    });

    await t.test('ownership and tool class are resolved on the main server; supplied authority is rejected', async () => {
      const request = await makeMine(b, bShovel);
      await call(b.token, `${path}/actions`, { ...request, tool: { toolClassId: 'shovel' } }, 400);
      await call(b.token, `${path}/actions`, { ...request, action: { ...request.action, toolClassId: 'shovel' } }, 400);
      await call(b.token, `${path}/actions`, { ...request, action: { ...request.action, toolInstanceId: aShovel } }, 400);
      const wrongClass = await makeMine(a, axes[0]);
      await call(a.token, `${path}/actions`, wrongClass, 400);
      assert.equal((await state(a)).xp, 0);
      assert.equal((await main!.get(Database).sql.selectFrom('inventory_world_reservations').selectAll().execute()).length, 0);
      const latest = await makeMine(b, bShovel);
      await call(b.token, `${path}/actions`, { ...latest, operationId: request.operationId });
      assert.equal((await state(b)).xp, 1); assert.deepEqual((await state(a)).cargo, []);
    });

    await t.test('collection credits the canonical inventory immediately and retries after a lost import reply never mint twice', async () => {
      const before = await state(b), material = before.cargo[0]; assert.ok(material);
      const count = async () => (await inventory(b)).items.filter(item => item.itemId === material.itemId).reduce((sum, item) => sum + item.quantity, 0);
      const baseline = await count(), request = { operationId: randomUUID(), expectedRevision: before.revision, action: { type: 'collect' } };
      const cargo = main!.get(WorldCargoService), accept = cargo.accept.bind(cargo); let lost = false;
      cargo.accept = async offer => { if (lost) throw new Error('import reply unavailable'); const result = await accept(offer); lost = true; throw new Error('lost import acknowledgement'); };
      await call(b.token, `${path}/actions`, request, 503);
      assert.equal(await count(), baseline + material.quantity);
      cargo.accept = accept;
      const collected = await call<WorldCommandResult>(b.token, `${path}/actions`, request);
      assert.equal(collected.inventoryDelivery?.status, 'imported');
      assert.deepEqual((await state(b)).cargo, []);
      assert.equal((await state(b)).status, 'active');
      assert.deepEqual(await call(b.token, `${path}/actions`, request), collected);
      assert.equal(await count(), baseline + material.quantity);
    });

    await t.test('lost world reply keeps a durable reservation across main-server restart and recovers without extra mining', async () => {
      const remote = main!.get(WorldRemote), deliver = remote.deliver.bind(remote);
      const mining = await makeMine(b, bShovel); let lost = false;
      remote.deliver = async envelope => {
        if (lost) throw new Error('simulated offline');
        const result = await deliver(envelope);
        if (envelope.payload.kind === 'action' && envelope.payload.request.command.operationId === mining.operationId) { lost = true; throw new Error('simulated lost response'); }
        return result;
      };
      await call(b.token, `${path}/actions`, mining, 503);
      const pending = await call<{ state: string }>(b.token, `${path}/operations/${mining.operationId}`); assert.equal(pending.state, 'pending');
      await call(b.token, `/item-instances/${bShovel}`, { operationId: randomUUID(), quantity: 1 }, 409, 'DELETE');
      const bag = await call<{ inventoryId: string }>(b.token, `/characters/${b.hero.id}/inventories`, { operationId: randomUUID(), name: 'Запасной рюкзак', capacity: 5 });
      await call(b.token, '/inventory-transfers', { operationId: randomUUID(), instanceId: bShovel, targetInventoryId: bag.inventoryId, quantity: 1 }, 409);
      process.env.RABBITMQ_URL = ''; await main!.close(); main = undefined; main = await mainApp();
      assert.equal((await main!.get(Database).sql.selectFrom('inventory_world_reservations').selectAll().where('instance_id', '=', bShovel).execute()).length, 1);
      process.env.RABBITMQ_URL = rabbitUrl;
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        await main!.get(WorldGatewayService).drain(worldId);
        if ((await call<{ state: string }>(b.token, `${path}/operations/${mining.operationId}`)).state === 'complete') break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const recovered = await call<WorldCommandResult>(b.token, `${path}/actions`, mining);
      assert.equal(recovered.outcome.xpGained, 1); assert.equal((await state(b)).xp, 2);
      assert.deepEqual(await call(b.token, `${path}/actions`, mining), recovered);
      assert.equal((await main!.get(Database).sql.selectFrom('inventory_world_reservations').selectAll().execute()).length, 0);
      const otherBag = (await inventory(b)).inventories.find(entry => !entry.primary)!;
      await call(b.token, '/inventory-transfers', { operationId: randomUUID(), instanceId: bShovel, targetInventoryId: otherBag.id, quantity: 1 });
      const primary = (await inventory(b)).inventories.find(entry => entry.primary)!;
      await call(b.token, '/inventory-transfers', { operationId: randomUUID(), instanceId: bShovel, targetInventoryId: primary.id, quantity: 1 });
    });

    // Put a known resource beside the party through the world owner's test fixture, never via the main server's SQL.
    const resource = async (blockId: string | null) => world!.get(WorldTransactions).run(async context => {
      const repository = world!.get(WorldRepository), record = (await repository.load(worldId, context))!;
      const position = { ...worldVoxel(record.state.location!.position!), x: Math.floor(record.state.location!.position!.x) + 2 };
      const region = record.state.regions.find(entry => entry.cellId === record.state.location!.cellId)!;
      // Keep the target supported and visible for every generated terrain seed.
      for (let x = position.x - 1; x <= position.x; x++) for (let y = position.y; y <= position.y + 3; y++)
        writeWorldBlock(region, { x, y, z: position.z }, null);
      writeWorldBlock(region, { ...position, y: position.y - 1 }, 'soil');
      writeWorldBlock(region, position, blockId); region.revision++;
      const revision = record.state.revision++; await repository.save(record.state, revision, context); return position;
    });
    await t.test('tree HP survives replay and a wrong canonical pickaxe cannot damage it', async () => {
      const content = await main!.get(ContentService).get(true), characters = main!.get(CharactersService);
      const strength = (value: number) => main!.get(MainTransactions).run(context => characters.update(a.hero.id, content, hero => { hero.baseAttributes = { ...hero.baseAttributes, strength: value }; }, context));
      await strength(25);
      try {
        const position = await resource('oak-trunk'), before = await state(a), pick = await grant(a, 'mining-pick');
        const request = { operationId: randomUUID(), expectedRevision: before.revision, action: { type: 'harvest', position, toolInstanceId: axes[0] } };
        const first = await call<WorldCommandResult>(a.token, `${path}/actions`, request);
        assert.equal(first.outcome.hit?.hp, 75); assert.deepEqual(first.outcome.loot, []); assert.equal(first.outcome.xpGained, 0);
        assert.deepEqual(await call(a.token, `${path}/actions`, request), first);
        const damaged = await state(a); assert.equal(damaged.xp, before.xp);
        await call(a.token, `${path}/actions`, { ...request, operationId: randomUUID(), expectedRevision: damaged.revision, action: { ...request.action, toolInstanceId: pick } }, 400);
        const { dayClock: savedClock, ...saved } = damaged;
        const { dayClock: restartedClock, ...restarted } = await state(a);
        assert.equal(restartedClock?.startedAt, savedClock?.startedAt);
        assert.deepEqual(restarted, saved);
        for (let hit = 2; hit <= 4; hit++) {
          const result = await call<WorldCommandResult>(a.token, `${path}/actions`, { ...request, operationId: randomUUID(), expectedRevision: (await state(a)).revision });
          assert.equal(result.outcome.hit?.hp, 100 - hit * 25);
          assert.equal(result.outcome.xpGained, hit === 4 ? 1 : 0);
        }
      } finally { await strength(100); }
    });

    await t.test('building reserves canonical stacks across lost replies, consumes once, and releases failed placements', async () => {
      const position = await resource(null), service = main!.get(InventoryService);
      const received = await service.receive(b.hero.id, 'flint', 8, randomUUID());
      for (let i = 0; i < 3; i++) await service.execute({ type: 'split', instanceId: received.itemIds[0], quantity: 2 }, randomUUID());
      await service.receive(b.hero.id, 'tree-resin', 2, randomUUID());
      const count = async (id: string) => (await inventory(b)).items.filter(item => item.itemId === id).reduce((sum, item) => sum + item.quantity, 0);
      const beforeFlint = await count('flint'), beforeResin = await count('tree-resin');
      const request = { operationId: randomUUID(), expectedRevision: (await state(b)).revision, action: { type: 'build', position, recipeId: 'stone-masonry' } };
      await call(b.token, `${path}/actions`, { ...request, build: { materials: [] } }, 400);
      const remote = main!.get(WorldRemote), deliver = remote.deliver.bind(remote); let lost = false;
      remote.deliver = async envelope => {
        if (lost) throw new Error('simulated construction offline');
        const result = await deliver(envelope);
        if (envelope.payload.kind === 'action' && envelope.payload.request.command.operationId === request.operationId) { lost = true; throw new Error('simulated lost building reply'); }
        return result;
      };
      await call(b.token, `${path}/actions`, request, 503);
      assert.equal(await count('flint'), beforeFlint); assert.equal(await count('tree-resin'), beforeResin);
      const held = await main!.get(Database).sql.selectFrom('inventory_world_reservations').selectAll().where('owner_id', '=', b.hero.id).execute();
      assert.equal(held.length, 3);
      await call(b.token, `/item-instances/${held[0].instance_id}`, { operationId: randomUUID(), quantity: 1 }, 409, 'DELETE');
      remote.deliver = deliver;
      const result = await call<WorldCommandResult>(b.token, `${path}/actions`, request);
      assert.equal(result.outcome.type, 'build');
      assert.equal(await count('flint'), beforeFlint - 4); assert.equal(await count('tree-resin'), beforeResin - 1);
      assert.deepEqual(await call(b.token, `${path}/actions`, request), result);
      assert.equal(await count('flint'), beforeFlint - 4);
      assert.equal((await state(b)).region!.blocks.find(block => JSON.stringify(block.position) === JSON.stringify(position))?.blockId, 'masonry');
      const blocked = { ...request, operationId: randomUUID(), expectedRevision: (await state(b)).revision };
      await call(b.token, `${path}/actions`, blocked, 400);
      assert.equal(await count('flint'), beforeFlint - 4); assert.equal(await count('tree-resin'), beforeResin - 1);
      assert.equal((await main!.get(Database).sql.selectFrom('inventory_world_reservations').selectAll().execute()).length, 0);
    });

    await t.test('a crafted flask fills once across redelivery and is imported into the member backpack', async () => {
      const service = main!.get(InventoryService), position = await resource('water');
      const count = async (id: string) => (await inventory(b)).items.filter(item => item.itemId === id).reduce((sum, item) => sum + item.quantity, 0);
      const fill = async (p = position) => ({ operationId: randomUUID(), expectedRevision: (await state(b)).revision, action: { type: 'fill', position: p } });
      await call(b.token, `${path}/actions`, await fill(), 400);
      await service.receive(b.hero.id, 'river-clay', 2, randomUUID());
      await service.receive(b.hero.id, 'peat', 1, randomUUID());
      await call(b.token, `/characters/${b.hero.id}/crafting/recipes/craft-clay-flask/apply`, { operationId: randomUUID() });
      assert.equal(await count('clay-flask'), 1);
      await call(b.token, `${path}/actions`, await fill({ ...position, y: 0 }), 400);
      assert.equal(await count('clay-flask'), 1);

      const remote = main!.get(WorldRemote), deliver = remote.deliver.bind(remote), request = await fill();
      try {
        remote.deliver = async envelope => {
          const result = await deliver(envelope);
          if (envelope.payload.kind === 'action' && envelope.payload.request.command.operationId === request.operationId)
            throw new Error('simulated lost filling reply');
          return result;
        };
        await call(b.token, `${path}/actions`, request, 503);
        assert.equal(await count('clay-flask'), 1);
      } finally { remote.deliver = deliver; }
      const outcome = await call<WorldCommandResult>(b.token, `${path}/actions`, request);
      assert.deepEqual(outcome.outcome.loot, [{ itemId: 'water-flask', quantity: 1 }]);
      assert.deepEqual(await call(b.token, `${path}/actions`, request), outcome);
      assert.equal(await count('clay-flask'), 0);
      const before = await state(b);
      const collection = { operationId: randomUUID(), expectedRevision: before.revision, action: { type: 'collect' } };
      await call(b.token, `${path}/actions`, collection);
      await call(b.token, `${path}/actions`, collection);
      assert.equal(await count('water-flask'), 1);
      assert.deepEqual((await state(b)).region, before.region);
    });

    await t.test('camp recipes use the station without consuming it, and rest and supplies are personal', async () => {
      const position = await resource(null);
      const service = main!.get(InventoryService);
      for (const [itemId, quantity] of [['oak-wood', 2], ['flint', 2], ['meat', 1], ['healing-herb', 2], ['water-flask', 1]] as const)
        await service.receive(b.hero.id, itemId, quantity, randomUUID());
      const amount = async (itemId: string) => (await inventory(b)).items.filter(item => item.itemId === itemId).reduce((sum, item) => sum + item.quantity, 0);
      const act = async (action: import('@game/core').WorldAction, expected = 201) => call<WorldCommandResult>(b.token, `${path}/actions`,
        { operationId: randomUUID(), expectedRevision: (await state(b)).revision, action }, expected);
      const meat = await amount('meat');
      await act({ type: 'camp', position, recipeId: 'roast-meat' }, 400);
      assert.equal(await amount('meat'), meat);
      await act({ type: 'build', position, recipeId: 'build-campfire' });
      const cooked = { operationId: randomUUID(), expectedRevision: (await state(b)).revision, action: { type: 'camp', position, recipeId: 'roast-meat' } };
      const first = await call<WorldCommandResult>(b.token, `${path}/actions`, cooked);
      assert.deepEqual(await call(b.token, `${path}/actions`, cooked), first);
      assert.equal(await amount('meat'), meat - 1);
      const potion = await amount('potion');
      const brewed = await act({ type: 'camp', position, recipeId: 'brew-camp-remedy' });
      assert.deepEqual(brewed.outcome.loot, [{ itemId: 'potion', quantity: 1 }, { itemId: 'clay-flask', quantity: 1 }]);
      await act({ type: 'collect' });
      assert.equal(await amount('potion'), potion + 1);
      assert.equal(await amount('roasted-meat'), 1);
      await world!.get(WorldTransactions).run(async context => {
        const repository = world!.get(WorldRepository), record = (await repository.load(worldId, context))!;
        const location = record.state.location!;
        (location.conditions ??= {})[b.hero.id] = { satiety: 40, hydration: 40, stamina: 40, mealHits: 0 };
        const revision = record.state.revision++;
        await repository.save(record.state, revision, context);
      });
      const leaderBefore = await state(a);
      assert.equal((await state(b)).healthBps, 2500);
      const restRequest = { operationId: randomUUID(), expectedRevision: (await state(b)).revision, action: { type: 'rest', position } };
      const rested = await call(b.token, `${path}/actions`, restRequest);
      const restedView = await state(b);
      assert.equal(restedView.condition?.stamina, 100);
      assert.equal(restedView.healthBps, 10000);
      await act({ type: 'supply', recipeId: 'eat-roast' });
      assert.equal((await state(b)).condition?.mealHits, 8);
      const flask = await amount('clay-flask');
      await act({ type: 'supply', recipeId: 'drink-water' });
      assert.equal((await state(b)).condition?.hydration, 100);
      await act({ type: 'collect' });
      assert.equal(await amount('clay-flask'), flask + 1);
      const other = await state(a);
      assert.deepEqual(other.condition, leaderBefore.condition);
      assert.equal(other.healthBps, leaderBefore.healthBps);
      for (const [itemId, quantity] of [['meat', 1], ['healing-herb', 2], ['water-flask', 2]] as const)
        await service.receive(b.hero.id, itemId, quantity, randomUUID());
      await act({ type: 'camp', position, recipeId: 'cook-trail-stew' });
      await act({ type: 'camp', position, recipeId: 'brew-herbal-tea' });
      await act({ type: 'collect' });
      assert.equal(await amount('trail-stew'), 1);
      assert.equal(await amount('herbal-tea'), 1);
      await act({ type: 'supply', recipeId: 'eat-trail-stew' });
      assert.equal((await state(b)).condition?.mealHits, 12);
      assert.equal((await state(b)).condition?.satiety, 100);
      assert.equal((await state(b)).region!.blocks.find(block => JSON.stringify(block.position) === JSON.stringify(position))?.blockId, 'campfire');

      await world!.get(WorldTransactions).run(async context => {
        const repository = world!.get(WorldRepository), record = (await repository.load(worldId, context))!;
        const location = record.state.location!;
        location.monsters = [{ kind: 'ent', position: { ...location.position! }, chasing: true, contact: true }];
        const revision = record.state.revision++;
        await repository.save(record.state, revision, context);
      });
      const snapshot = await state(a);
      const { id } = await call<{ id: string }>(a.token, `${path}/encounters`, {
        kind: 'ent', revision: snapshot.revision, partyRevision: snapshot.partyRevision, participantIds: [a.hero.id, b.hero.id],
      });
      let battle = await call<Battle>(a.token, '/battles/' + id);
      const companion = battle.fighters.find(fighter => fighter.characterId === b.hero.id)!;
      assert.ok(companion.hp > companion.stats.maxHp / 2, 'the rested hero enters with recovered health');
      for (const member of [a, b]) if (battle.status === 'active' && battle.fighters.some(f => f.characterId === member.hero.id && f.hp > 0)) {
        battle = await call<Battle>(member.token, `/battles/${id}/actions`, { characterId: member.hero.id, version: battle.version, action: { type: 'surrender' } });
      }
      assert.equal((await state(b)).healthBps, 2500);
      assert.deepEqual(await call(b.token, `${path}/actions`, restRequest), rested);
      assert.equal((await state(b)).healthBps, 2500, 'an old receipt cannot heal injuries incurred after it');
    });

    await t.test('two canonical axes work by class; leadership changes preserve the altered world', async () => {
      for (const [index, blockId] of ['oak-trunk', 'pine-trunk'].entries()) {
        const position = await resource(blockId), before = await state(a);
        await call(a.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: before.revision, action: { type: 'harvest', position, toolInstanceId: axes[index] } });
      }
      const before = await state(a);
      await partyAction(a, { type: 'transfer', targetPlayerId: b.account.id });
      const after = await state(b);
      assert.equal(after.id, before.id); assert.deepEqual(after.location, before.location); assert.deepEqual(after.region, before.region);
      assert.equal(after.leaderPlayerId, b.account.id); assert.ok(after.ownerFence > before.ownerFence);
      await call(a.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: after.revision, action: { type: 'leave' } }, 403);
      await call(b.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: after.revision, action: { type: 'leave' } });
      await call(b.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: after.revision + 1, action: { type: 'enter' } });
    });

    await t.test('exclusion revokes fresh access but preserves owner cargo; rejoining does not generate a fresh region', async () => {
      const before = await state(a), oldMembership = (await parties(a)).party!.members.find(member => member.playerId === a.account.id)!.membershipId;
      await partyAction(b, { type: 'kick', targetPlayerId: a.account.id });
      await call(a.token, path, undefined, 403);
      assert.deepEqual(await call(a.token, '/world/expeditions/current'), { worldId: null, state: null });
      const manifests = await sealed(a); assert.deepEqual(manifests[0].cargo, before.cargo);
      await call(a.token, `${path}/manifests?characterId=${b.hero.id}`, undefined, 403);
      const invitation = await partyAction(b, { type: 'invite', targetPlayerId: a.account.id });
      await partyAction(a, { type: 'accept', invitationId: invitation.invitationId });
      const rejoined = await state(a); assert.equal(rejoined.xp, before.xp); assert.deepEqual(rejoined.cargo, []); assert.deepEqual(rejoined.region, before.region);
      assert.notEqual((await parties(a)).party!.members.find(member => member.playerId === a.account.id)!.membershipId, oldMembership);
    });

    await t.test('an admitted action settles before the queued exclusion, while fresh excluded commands fail immediately', async () => {
      const position = await resource('oak-trunk'), before = await state(a);
      const mining = { operationId: randomUUID(), expectedRevision: before.revision, action: { type: 'harvest', position, toolInstanceId: axes[0] } };
      const remote = main!.get(WorldRemote), deliver = remote.deliver.bind(remote);
      remote.deliver = async () => { throw new Error('simulated offline before delivery'); };
      await call(a.token, `${path}/actions`, mining, 503);
      await partyAction(b, { type: 'kick', targetPlayerId: a.account.id });
      await call(a.token, `${path}/actions`, { ...mining, operationId: randomUUID() }, 403);
      await call(a.token, path, undefined, 403);
      remote.deliver = deliver;
      await call(a.token, `${path}/actions`, mining);
      const manifests = await sealed(a); assert.equal(manifests.length, 2); assert.equal(new Set(manifests.map(entry => entry.id)).size, 2);
      assert.equal((await main!.get(Database).sql.selectFrom('inventory_world_reservations').selectAll().execute()).length, 0);
    });

    await t.test('character changes keep loot attached to the old hero, and disband closes the same world', async () => {
      const position = await resource('soil'), before = await state(b);
      await call(b.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: before.revision,
        action: { type: 'harvest', position, toolInstanceId: bShovel } });
      const original = await state(b);
      const previousManifests = new Set((await sealed(b)).map(manifest => manifest.id));
      const newCargo = async () => (await sealed(b, b.hero.id)).filter(manifest => !previousManifests.has(manifest.id)).map(manifest => manifest.cargo);
      const another = await call<Character>(b.token, '/characters', { name: 'Другой герой' });
      await call(b.token, '/identity/session/character', { characterId: another.id });
      await call(b.token, path, undefined, 409);
      await call(b.token, '/world/expeditions/current', undefined, 409);
      await partyAction(b, { type: 'change-character' });
      const switched = await state(b); assert.equal(switched.xp, 0); assert.deepEqual(switched.cargo, []);
      assert.deepEqual(await newCargo(), [original.cargo]);
      await partyAction(b, { type: 'disband' });
      await main!.get(WorldGatewayService).drain(worldId);
      const record = await world!.get(WorldTransactions).run(context => world!.get(WorldRepository).load(worldId, context));
      assert.equal(record!.state.status, 'closed'); assert.deepEqual(record!.state.regions, []);
      assert.deepEqual(await newCargo(), [original.cargo]);
      await call(b.token, `${path}/actions`, { operationId: randomUUID(), expectedRevision: record!.state.revision, action: { type: 'enter' } }, 403);
    });

    await t.test('database maps launch the chosen region, party boss and dungeon with safe retries', async () => {
      const leader = await addActor('Картограф'), guest = await addActor('Проводник');
      const root = `/world-maps/${defaultWorldMapId}`;
      const enter = (who: typeof leader, locationId: string, operationId = randomUUID(), status = 201, parent = root) =>
        call<WorldMapEntry>(who.token, `${parent}/locations/${locationId}/enter`, { operationId }, status);
      const firstMap = await call<WorldMapView>(leader.token, root);
      assert.equal(firstMap.locations.length, 5);
      await call('', root, undefined, 401);
      const map = { id: 'hidden-shore', name: 'Скрытый берег', description: 'Дополнительная карта из базы', image: firstMap.image,
        imageWidth: firstMap.imageWidth, imageHeight: firstMap.imageHeight };
      const database = main!.get(Database);
      const importData = worldMapCatalogSchema.parse({ maps: [map], locations: [
        { id: 'shore-portal', mapId: defaultWorldMapId, name: 'Портал на берег', description: '', image: firstMap.image,
          x: 9000, y: 4600, target: { kind: 'map', key: map.id } },
        { id: 'shore-base', mapId: map.id, name: 'Мастерская', description: '', image: firstMap.image,
          x: 5000, y: 5000, minimumLevel: 2, target: { kind: 'base', key: 'personal' } },
      ] });
      await database.run(context => saveWorldMapCatalog(database.session(context), importData));
      const pointsOnly = worldMapCatalogSchema.parse({ ...importData, maps: [] });
      await database.run(context => saveWorldMapCatalog(database.session(context), pointsOnly));
      assert.deepEqual(await enter(leader, 'shore-portal'), { kind: 'map', mapId: map.id });
      assert.equal((await call<WorldMapView>(leader.token, '/world-maps/' + map.id)).locations[0].name, 'Мастерская');
      await enter(leader, 'shore-base', randomUUID(), 403, '/world-maps/' + map.id);
      await enter(leader, 'shore-base', randomUUID(), 404);
      assert.deepEqual(await enter(leader, 'home-camp'), { kind: 'base' });

      const operationId = randomUUID();
      const expedition = await enter(leader, 'copper-foothills', operationId);
      assert.equal(expedition.kind, 'expedition');
      if (expedition.kind !== 'expedition') assert.fail('Expected a 3D expedition');
      assert.deepEqual(await enter(leader, 'copper-foothills', operationId), expedition);
      assert.deepEqual(await call(leader.token, '/world/expeditions/current'), {
        worldId: expedition.worldId, state: 'active', locationId: 'copper-foothills',
      });
      const snapshot = await call<WorldExpeditionView>(leader.token, `/world/expeditions/${expedition.worldId}`);
      assert.equal(snapshot.destination?.profile, 'foothills');
      assert.equal(snapshot.biomes[0].name, 'Медное предгорье');
      await enter(leader, 'whispering-forest', randomUUID(), 409);

      const invite = await partyAction(leader, { type: 'invite', targetPlayerId: guest.account.id });
      await partyAction(guest, { type: 'accept', invitationId: invite.invitationId });
      assert.deepEqual(await enter(guest, 'copper-foothills'), expedition);
      await enter(guest, 'titan-pass', randomUUID(), 403);
      const operation = randomUUID();
      const boss = await enter(leader, 'titan-pass', operation);
      assert.equal(boss.kind, 'battle');
      if (boss.kind !== 'battle') assert.fail('Expected a battle');
      assert.deepEqual(await enter(leader, 'titan-pass', operation), boss);
      assert.deepEqual(await enter(guest, 'titan-pass'), boss);
      let battle = await call<Battle>(guest.token, '/battles/' + boss.battleId);
      assert.equal(battle.mapEncounter?.kind, 'world-boss');
      assert.equal(battle.totalWaves, 1);
      assert.deepEqual(battle.fighters.filter(f => !f.npc).map(f => f.characterId).sort(), [leader.hero.id, guest.hero.id].sort());
      assert.ok(battle.fighters.some(f => f.npc && f.name === 'Гранитный титан' && f.stats.maxHp > 465));
      for (const actor of [leader, guest]) if (battle.status === 'active' && battle.fighters.some(f => f.characterId === actor.hero.id && f.hp > 0)) {
        battle = await call<Battle>(actor.token, `/battles/${boss.battleId}/actions`, {
          characterId: actor.hero.id, version: battle.version, action: { type: 'surrender' },
        });
      }
      const dungeon = await enter(leader, 'buried-vault');
      assert.equal(dungeon.kind, 'battle');
      if (dungeon.kind !== 'battle') assert.fail('Expected a dungeon');
      const waves = await call<Battle>(leader.token, '/battles/' + dungeon.battleId);
      assert.equal(waves.mapEncounter?.kind, 'dungeon');
      assert.deepEqual(waves.content.balance.dungeonWaves, ['sentinel', 'wisp', 'warden']);
      assert.equal(waves.totalWaves, 3);
    });
  } finally {
    if (main) await main.close(); if (world) await world.close();
    await removeTestQueues(rabbitUrl, rabbitNamespace);
    const mongo = new MongoClient(mongoUrl); try { await mongo.connect(); await mongo.db(mongoName).dropDatabase(); } finally { await mongo.close(); }
    const redis = new Redis(redisUrl); try { const keys = await redis.keys(`${namespace}:*`); if (keys.length) await redis.del(...keys); } finally { redis.disconnect(); }
    if (created) await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`); await admin.end();
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
