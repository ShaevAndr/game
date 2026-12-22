import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { homeBasePlot, type HomeBaseBuild, type HomeBaseCommand, type HomeBaseState, type InventoryView } from '@game/core';
import { Database } from '../../src/infrastructure/database/database.service';
import { InventoryService } from '../../src/modules/inventory/application/inventory.service';

type Request = <T>(path: string, body?: object, status?: number, method?: string) => Promise<T>;

export async function verifyHomeBase(app: INestApplication, request: Request, heroId: string, origin: string, token: string) {
  const path = `/characters/${heroId}/home-base`;
  const invPath = `/characters/${heroId}/inventories`;
  const getInventory = () => request<InventoryView>(invPath);
  const getBase = () => request<HomeBaseState>(path);
  const apply = (command: HomeBaseCommand, status = 201) => request<HomeBaseState>(path + '/actions', command, status);
  const place = (kind: HomeBaseBuild, y: number, z: number, expectedRevision: number): HomeBaseCommand => ({
    operationId: randomUUID(), expectedRevision,
    action: { type: 'place', kind, position: { x: 18, y, z }, player: homeBasePlot.spawn },
  });
  const inventory = app.get(InventoryService);
  for (const [itemId, quantity] of [['flint', 2], ['oak-wood', 4], ['tree-resin', 1], ['healing-herb', 1]] as const) {
    await inventory.receive(heroId, itemId, quantity, randomUUID());
  }

  assert.deepEqual(await getBase(), { revision: 0, objects: [] });
  const before = await getInventory();
  const stone = place('masonry', 1, 17, 0);
  const rival = place('masonry', 1, 18, 0);
  const results = await Promise.all([stone, rival].map(command => fetch(`${origin}/api/v1${path}/actions`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  })));
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  const winner = results[0].status === 201 ? stone : rival;
  const built = await getBase();
  assert.equal(built.revision, 1);
  assert.deepEqual(built.objects, [{ position: winner.action.position, kind: 'masonry' }]);
  assert.deepEqual(await apply(winner), built);
  await apply({ ...winner, action: { ...winner.action, position: { x: 18, y: 1, z: 15 } } }, 409);

  const materialCount = (view: InventoryView, itemId: string) => view.items
    .filter(item => item.itemId === itemId && item.inventoryId === heroId).reduce((sum, item) => sum + item.quantity, 0);
  assert.equal(materialCount(await getInventory(), 'flint'), materialCount(before, 'flint') - 1);

  const stacked = await apply(place('masonry', 2, winner.action.position.z, 1));
  assert.equal(stacked.objects.length, 2);
  const withChest = await apply(place('chest', 1, 16, 2));
  const chest = withChest.objects.find(object => object.kind === 'chest');
  assert.ok(chest);
  const bags = await getInventory();
  assert.ok(bags.inventories.some(container => container.id === chest.inventoryId && container.capacity === 24));
  const item = bags.items.find(entry => entry.inventoryId === heroId && entry.itemId === 'woodcutting-axe');
  assert.ok(item);
  await request('/inventory-transfers', { operationId: randomUUID(), instanceId: item.id, targetInventoryId: chest.inventoryId, quantity: 1 });
  await apply(place('chest', 1, 15, 3), 400);
  assert.equal((await getInventory()).inventories.length, bags.inventories.length);
  assert.deepEqual(await getBase(), withChest);

  const planted = await apply(place('herb', 1, 15, 3));
  const herb = planted.objects.find(object => object.kind === 'herb');
  assert.ok(herb);
  assert.ok(herb.readyAt > Date.now());
  const harvest: HomeBaseCommand = {
    operationId: randomUUID(), expectedRevision: planted.revision,
    action: { type: 'harvest', position: herb.position, player: homeBasePlot.spawn },
  };
  await apply(harvest, 400);

  // Advance the persisted crop clock in the fixture without waiting five minutes.
  herb.readyAt = Date.now() - 1;
  await app.get(Database).sql.updateTable('home_bases').set({ data: JSON.stringify(planted) }).where('character_id', '=', heroId).execute();
  const beforeHarvest = await getInventory();
  const harvested = await apply(harvest);
  assert.deepEqual(await apply(harvest), harvested);
  assert.equal(materialCount(await getInventory(), 'healing-herb'), materialCount(beforeHarvest, 'healing-herb') + 2);
  assert.ok(harvested.objects.every(object => object.kind !== 'herb'));
  return { path, invPath, snapshot: harvested, chestId: chest.inventoryId, storedItemId: item.id };
}
