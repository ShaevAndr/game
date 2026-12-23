import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import {
  applyInventoryCommand, checkHomeBaseAction, createCharacter, generateHomeBaseTerrain, hitHomeBaseStructure,
  hitHomeBaseTerrain, homeBaseBuilds, homeBaseMinY, homeBasePlot, homeBaseTerrainReader, homeBaseView,
  resolveWorldTool, seedContent,
  type HomeBaseCommand, type HomeBaseState, type InventoryState, type VoxelPosition,
} from '@game/core';

test('3D base: movement, placement, digging, chest transfer and return', { timeout: 60000 }, async t => {
  const { preview } = await import('vite');
  const vite = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  t.after(() => new Promise<void>(resolve => vite.httpServer.close(() => resolve())));
  const address = vite.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  page.setDefaultTimeout(12000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  const account = { id: randomUUID(), name: 'Строитель', createdAt: new Date().toISOString() };
  const hero = { ...createCharacter(randomUUID(), 'Садовник', seedContent), accountId: account.id };
  const terrain = generateHomeBaseTerrain(hero.id);
  const chestId = randomUUID();
  let state: HomeBaseState = { revision: 0, objects: [] };
  let inventory: InventoryState = { ownerId: hero.id, inventories: [
    { id: hero.id, ownerId: hero.id, name: 'Рюкзак', primary: true, capacity: 50 },
  ], items: [] };
  let clock = Date.now();
  const ids = { flint: randomUUID(), 'oak-wood': randomUUID(), 'tree-resin': randomUUID(), 'healing-herb': randomUUID() };
  inventory.items = Object.entries(ids).map(([itemId, id]) => ({
    id, itemId, ownerId: hero.id, inventoryId: hero.id, quantity: 10, equippedSlot: null,
  }));
  const pickId = randomUUID();
  inventory.items.push({ id: pickId, itemId: 'mining-pick', ownerId: hero.id, inventoryId: hero.id, quantity: 1, equippedSlot: null });
  await page.addInitScript({ content: "window.__name = fn => fn; sessionStorage.setItem('game-session-token', 'base-fixture');" });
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
    if (path === '/parties') return send({ party: null, incoming: [], outgoing: [], players: [], capacity: 6, serverTime: clock });
    if (path === '/social') return send({ revision: 1, visibilityRevision: 1, relationships: [] });
    if (path === '/chat/feed') return send({ messages: [], before: '', after: '', hasMore: false, partyAccess: null });
    if (path === '/world/expeditions/current') return send({ worldId: null, state: null });
    if (path === '/world/cargo') return send([]);
    if (path === `/characters/${hero.id}/inventories`) return send({
      ...inventory, definitions: seedContent.items, groups: seedContent.itemGroups, items: inventory.items.map(item => ({ ...item, actions: [] })),
    });
    if (path === '/inventory-transfers') {
      const transfer = applyInventoryCommand([inventory], { ...body, type: 'transfer' }, seedContent.items, seedContent.itemGroups, randomUUID);
      inventory = transfer.states[0];
      return send(transfer.result, 201);
    }
    if (path === `/characters/${hero.id}/home-base`) return send(homeBaseView(state, clock));
    if (path === `/characters/${hero.id}/home-base/scene`) return send({ plot: homeBasePlot, terrain });
    if (path === `/characters/${hero.id}/home-base/actions`) {
      const command = body as HomeBaseCommand;
      assert.equal(command.expectedRevision, state.revision);
      const object = checkHomeBaseAction(state, command.action, clock, terrain);
      const { action } = command;
      if (action.type === 'place') {
        for (const cost of homeBaseBuilds[action.kind].ingredients) inventory.items.find(item => item.itemId === cost.itemId)!.quantity -= cost.quantity;
        const { position, kind } = action;
        if (kind === 'chest') {
          inventory.inventories.push({ id: chestId, ownerId: hero.id, name: 'Деревянный сундук', primary: false, capacity: 24 });
          state.objects.push({ kind, position, inventoryId: chestId });
        } else if (kind === 'herb') {
          state.objects.push({ kind, position, readyAt: clock + 300000 });
        } else state.objects.push({ kind, position });
      } else if (action.type === 'hit') {
        assert.equal(action.instanceId, pickId);
        const tool = resolveWorldTool(inventory, action.instanceId, seedContent.items);
        const cell = homeBaseTerrainReader(terrain, state.terrainChanges)(action.position);
        if (cell) {
          const outcome = hitHomeBaseTerrain(cell, tool);
          (state.terrainChanges ??= []).push({ position: action.position, hp: outcome.hp });
        } else {
          assert.ok(object && object.kind !== 'herb');
          object.hp = hitHomeBaseStructure(object, tool).hp;
        }
        state.lastHitAt = clock;
      } else state.objects = state.objects.filter(entry => entry !== object);
      state.revision++;
      return send(homeBaseView(state, clock), 201);
    }
    return send({ message: 'Unexpected endpoint: ' + path }, 404);
  });

  await page.goto(origin + '/#base');
  const canvas = page.frameLocator('iframe').locator('canvas');
  await canvas.waitFor();
  assert.ok(await canvas.evaluate(element => !!(element as HTMLCanvasElement).getContext('webgl2')));
  const frame = page.frames().find(entry => entry.url().endsWith('/world.html'))!;
  const readout = frame.locator('#position-info');
  await frame.waitForFunction(() => !!document.querySelector<HTMLElement>('#position-info')!.dataset.z);
  const before = Number(await readout.getAttribute('data-z'));
  await canvas.click();
  await frame.waitForFunction(() => !!document.pointerLockElement);
  await page.keyboard.down('w');
  try {
    await frame.waitForFunction(value => Math.abs(Number(document.querySelector<HTMLElement>('#position-info')!.dataset.z) - value) > 1.5, before);
  } finally { await page.keyboard.up('w'); }
  await page.keyboard.press('Escape');
  await frame.waitForFunction(() => !document.pointerLockElement);

  // Simulate aiming at exact voxels and let the host page submit the normal REST commands.
  const projected = ({ x, y, z }: VoxelPosition) => ({ x, y: y - homeBaseMinY, z });
  const sceneAction = (type: 'build' | 'hit' | 'use', x: number, y: number, z: number, player = homeBasePlot.spawn) => frame.evaluate(
    ({ type, x, y, z, player }) => parent.postMessage({ channel: 'game-world', type, position: { x, y, z }, player }, location.origin),
    { type, ...projected({ x, y, z }), player: projected(player) },
  );
  const build = async (label: RegExp, y: number, z: number) => {
    await page.getByRole('button', { name: label }).click();
    const response = page.waitForResponse(response => response.url().endsWith('/home-base/actions'));
    await sceneAction('build', 18, y, z);
    assert.equal((await response).status(), 201);
  };
  await build(/Каменный блок/, 1, 17);
  await page.getByLabel('Инструмент в руке').selectOption(pickId);
  const hit = page.waitForResponse(response => response.url().endsWith('/home-base/actions'));
  await sceneAction('hit', 18, 1, 17);
  const hitResponse = await hit;
  assert.equal(hitResponse.status(), 201);
  assert.deepEqual((await hitResponse.json()).objects, [{ kind: 'masonry', position: { x: 18, y: 1, z: 17 }, hp: 30 }]);
  await build(/Деревянный блок/, 2, 17);
  await build(/Деревянный сундук/, 1, 16);
  await build(/Лекарственная трава/, 1, 18);

  const dig = async (position: VoxelPosition, player: VoxelPosition) => {
    clock += 250;
    await page.getByLabel('Инструмент в руке').selectOption(pickId);
    const response = page.waitForResponse(response => response.url().endsWith('/home-base/actions'));
    await sceneAction('hit', position.x, position.y, position.z, player);
    const hit = await response;
    assert.equal(hit.status(), 201);
    const { action } = hit.request().postDataJSON() as HomeBaseCommand;
    assert.deepEqual(action.position, position);
    assert.deepEqual(action.player, player);
  };
  for (const [x, z] of [[18, 14], [17, 14], [18, 13], [17, 13]]) {
    await dig({ x, y: 0, z }, { x: 18, y: 1, z: 14 });
  }
  await dig({ x: 18, y: -1, z: 14 }, { x: 18, y: 0, z: 14 });
  assert.deepEqual(state.terrainChanges?.at(-1), { position: { x: 18, y: -1, z: 14 }, hp: 2 });
  await page.locator('.home-base-tools button:not(:disabled)').first().waitFor();
  await sceneAction('use', 18, 1, 16);
  const dialog = page.getByRole('dialog', { name: 'Деревянный сундук' });
  await dialog.getByRole('heading', { name: /Сундук/ }).waitFor();
  const flint = seedContent.items.find(item => item.id === 'flint')!.name;
  await dialog.locator('li').filter({ hasText: flint }).getByRole('button', { name: 'Положить' }).click();
  await dialog.locator('li').filter({ hasText: flint }).getByRole('button', { name: 'Забрать' }).waitFor();
  await page.keyboard.press('Escape');

  clock += 300001;
  await page.getByRole('button', { name: 'В мир', exact: true }).click();
  await page.getByRole('button', { name: 'База', exact: true }).click();
  await canvas.waitFor();
  assert.equal(state.objects.length, 4);
  const restored = page.frames().find(entry => entry.url().endsWith('/world.html'))!;
  await restored.evaluate(({ position, player }) => parent.postMessage({ channel: 'game-world', type: 'use',
    position, player }, location.origin), { position: projected({ x: 18, y: 1, z: 16 }), player: projected(homeBasePlot.spawn) });
  await dialog.locator('li').filter({ hasText: flint }).getByRole('button', { name: 'Забрать' }).waitFor();
  assert.equal(await page.getByText('3D-сцена недоступна').count(), 0);
  assert.deepEqual(errors, []);
});
