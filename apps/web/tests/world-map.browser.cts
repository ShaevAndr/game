import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import atlas from '../../server/src/infrastructure/database/seeds/world-maps.json';
import {
  createCharacter, createVoxelWorld, defaultWorldSettings, initialWorldCatalog, newBattle, seedContent, startBattle,
  worldMapCatalogSchema, worldView, type Battle, type WorldActor, type WorldMapView, type VoxelWorld,
} from '@game/core';

test('world atlas pins and destinations open expedition, boss and additional map', { timeout: 90000 }, async t => {
  const { preview } = await import('vite');
  const vite = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  t.after(() => new Promise<void>(resolve => vite.httpServer.close(() => resolve())));
  const address = vite.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const account = { id: randomUUID(), name: 'Путник', createdAt: new Date().toISOString() };
  const hero = { ...createCharacter(randomUUID(), 'Следопыт', seedContent), accountId: account.id };
  const actor: WorldActor = { partyId: randomUUID(), playerId: account.id, characterId: hero.id, membershipId: randomUUID(), isLeader: true };
  const seed = worldMapCatalogSchema.parse(atlas);
  const map: WorldMapView = { ...seed.maps[0], locations: seed.locations.map(({ target, ...location }) => ({ ...location, kind: target.kind })) };
  const extra: WorldMapView = { ...map, id: 'hidden-shore', name: 'Дальний берег', locations: [] };
  map.locations.push({ ...map.locations[4], id: 'crossing', name: 'Переправа', kind: 'map', x: 8750, y: 4650 });
  let expedition: VoxelWorld | undefined, battle: Battle | undefined;
  let retriedId: string | undefined;
  await page.addInitScript({ content: "window.__name = fn => fn; sessionStorage.setItem('game-session-token', 'atlas-fixture');" });
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    const send = (json: unknown, status = 200) => route.fulfill({ json, status });
    const body = route.request().postDataJSON();
    if (path === '/identity/session') return send({ account, characterId: hero.id, expiresAt: Date.now() + 600000 });
    if (path === '/accounts') return send([account]);
    if (path === '/characters') return send([hero]);
    if (path === '/content') return send(seedContent);
    if (path.startsWith('/battles/arena/')) return send({ incoming: [], outgoing: [], activeBattleId: null });
    if (path === '/parties') return send({ party: null, incoming: [], outgoing: [], players: [], capacity: 6, serverTime: Date.now() });
    if (path === '/chat/feed') return send({ messages: [], before: '', after: '', hasMore: false, partyAccess: null });
    if (path === '/social') return send({ revision: 1, visibilityRevision: 1, relationships: [] });
    if (path === '/world/expeditions/current') return send(expedition
      ? { worldId: expedition.id, state: 'active', locationId: expedition.destination?.id } : { worldId: null, state: null });
    if (path === '/world/cargo') return send([]);
    if (path === `/characters/${hero.id}/inventories`) return send({
      ownerId: hero.id, inventories: [], items: [], definitions: seedContent.items, groups: seedContent.itemGroups,
    });
    if (path === '/world/expeditions/' + expedition?.id && expedition) return send({
      ...worldView(expedition, actor), members: [actor], leaderPlayerId: account.id, partyRevision: 1, ownerFence: 1,
    });
    if (path === '/battles/' + battle?.id && battle) return send(battle);
    if (path === '/world-maps/' + map.id) return send(map);
    if (path === '/world-maps/' + extra.id) return send(extra);
    if (path.endsWith('/locations/crossing/enter')) return send({ kind: 'map', mapId: extra.id }, 201);
    if (path.endsWith('/locations/copper-foothills/enter')) {
      if (!retriedId) {
        retriedId = body.operationId;
        return send({ message: 'Результат перехода уточняется' }, 503);
      }
      assert.equal(body.operationId, retriedId);
      expedition = createVoxelWorld({ id: randomUUID(), seed: 1, partyId: actor.partyId, settings: defaultWorldSettings,
        catalog: initialWorldCatalog, items: seedContent.items, destination: { id: 'copper-foothills', mapId: map.id, name: 'Медное предгорье', profile: 'foothills' },
        gatherers: [{ playerId: actor.playerId, characterId: actor.characterId, xp: 0 }] });
      return send({ kind: 'expedition', worldId: expedition.id }, 201);
    }
    if (path.endsWith('/locations/titan-pass/enter')) {
      const content = structuredClone(seedContent);
      content.balance.dungeonWaves = ['granite-titan'];
      battle = newBattle(randomUUID(), 'Гранитный титан', 'dungeon', 'on-match', hero, content);
      battle.mapEncounter = { mapId: map.id, locationId: 'titan-pass', kind: 'world-boss', key: 'granite-titan' };
      startBattle(battle, () => 0);
      return send({ kind: 'battle', battleId: battle.id }, 201);
    }
    return send({ message: 'Unexpected endpoint: ' + path }, 404);
  });

  await page.goto(origin + '/#map');
  await page.getByRole('heading', { name: map.name, exact: true }).waitFor();
  assert.equal(await page.locator('.atlas-map-art').evaluate(image => (image as HTMLImageElement).decode().then(() => (image as HTMLImageElement).naturalWidth)), 1536);
  if (process.env.ATLAS_SCREENSHOT) await page.screenshot({ path: process.env.ATLAS_SCREENSHOT, fullPage: true });
  assert.equal(await page.locator('.atlas-pin').count(), 6);

  await page.getByRole('button', { name: 'Медное предгорье на карте', exact: true }).click();
  const delayed = page.waitForResponse(response => response.url().endsWith('/locations/copper-foothills/enter'));
  await page.getByRole('button', { name: 'Отправиться' }).click();
  assert.equal((await delayed).status(), 503);
  await page.getByRole('alert').filter({ hasText: 'Результат перехода уточняется' }).waitFor();
  await page.getByRole('button', { name: 'Отправиться' }).click();
  await page.getByRole('heading', { name: 'Медное предгорье', exact: true }).waitFor();
  await page.getByRole('group', { name: 'Карта экспедиции' }).waitFor();
  await page.getByRole('button', { name: '← Карта мира', exact: true }).click();
  await page.getByRole('heading', { name: map.name, exact: true }).waitFor();

  await page.getByRole('button', { name: 'Гранитный титан на карте', exact: true }).click();
  await page.getByRole('button', { name: 'Отправиться' }).click();
  await page.locator('.page-heading h1').getByText('Гранитный титан', { exact: true }).waitFor();
  await page.getByText('Мировой босс', { exact: true }).waitFor();
  await page.getByRole('button', { name: '← Карта мира', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Переправа на карте', exact: true }).click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByRole('button', { name: 'Отправиться' }).click();
  await page.getByRole('heading', { name: 'Дальний берег', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#map/hidden-shore');
  assert.deepEqual(errors, []);
});
