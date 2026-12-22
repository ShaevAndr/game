import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { homeBaseDropMs, homeBaseFeatures, homeBasePlot, type HomeBaseAction, type HomeBaseBuild,
  type HomeBaseCommand, type HomeBaseView, type InventoryView } from '@game/core';
import { Database } from '../../src/infrastructure/database/database.service';
import { InventoryService } from '../../src/modules/inventory/application/inventory.service';

type Request = <T>(path: string, body?: object, status?: number, method?: string) => Promise<T>;

export async function verifyHomeBase(app: INestApplication, request: Request, heroId: string, origin: string, token: string) {
  const path = `/characters/${heroId}/home-base`;
  const invPath = `/characters/${heroId}/inventories`;
  const getInventory = () => request<InventoryView>(invPath);
  const getBase = () => request<HomeBaseView>(path);
  const apply = (command: HomeBaseCommand, status = 201) => request<HomeBaseView>(path + '/actions', command, status);
  const place = (kind: HomeBaseBuild, y: number, z: number, expectedRevision: number): HomeBaseCommand => ({
    operationId: randomUUID(), expectedRevision,
    action: { type: 'place', kind, position: { x: 18, y, z }, player: homeBasePlot.spawn },
  });
  const inventory = app.get(InventoryService);
  for (const [itemId, quantity] of [['flint', 2], ['oak-wood', 4], ['tree-resin', 1], ['healing-herb', 1]] as const) {
    await inventory.receive(heroId, itemId, quantity, randomUUID());
  }

  assert.deepEqual(await getBase(), { revision: 0, objects: [], drops: [],
    features: homeBaseFeatures.map(feature => ({ id: feature.id, hp: feature.maxHp })) });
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

  const run = (snapshot: HomeBaseView, action: HomeBaseAction, status = 201) =>
    apply({ operationId: randomUUID(), expectedRevision: snapshot.revision, action }, status);
  const scene = await request<{ features: typeof homeBaseFeatures; waterIngredientItemId: string }>(path + '/scene');
  assert.deepEqual(scene.features, homeBaseFeatures);
  assert.equal(scene.waterIngredientItemId, 'clay-flask');
  const tree = scene.features[0];
  const water = scene.features.find(feature => feature.kind === 'water')!;
  const pick = (await getInventory()).items.find(entry => entry.itemId === 'mining-pick' && entry.inventoryId === heroId)!;
  const axe = (await inventory.receive(heroId, 'woodcutting-axe', 1, randomUUID())).itemIds[0];
  const hit = { type: 'hit', position: tree.position, player: homeBasePlot.spawn, instanceId: pick.id } as const;
  const firstHit: HomeBaseCommand = { operationId: randomUUID(), expectedRevision: harvested.revision, action: hit };
  await run(harvested, { ...hit, player: { x: 1.5, y: 1, z: 1.5 } }, 400);
  await run(harvested, { ...hit, instanceId: item.id }, 400);
  const beforeHits = materialCount(await getInventory(), 'oak-wood');
  let gathering = await apply(firstHit);
  const hp = (view: HomeBaseView) => view.features.find(feature => feature.id === tree.id)!.hp;
  const weakDamage = tree.maxHp - hp(gathering);
  assert.ok(weakDamage > 0 && hp(gathering) > 0);
  assert.deepEqual(await apply(firstHit), gathering);
  assert.equal(materialCount(await getInventory(), 'oak-wood'), beforeHits);

  const db = app.get(Database).sql;
  const nextHit = { ...hit, instanceId: axe };
  await db.updateTable('home_bases').set({ data: JSON.stringify({ ...gathering, lastHitAt: Date.now() + 1000 }) })
    .where('character_id', '=', heroId).execute();
  await run(gathering, nextHit, 400);
  for (let count = 0; count < tree.maxHp && hp(gathering) > 0; count++) {
    await db.updateTable('home_bases').set({ data: JSON.stringify(gathering) }).where('character_id', '=', heroId).execute();
    const updated = await run(gathering, nextHit);
    assert.ok(hp(updated) < hp(gathering));
    if (count === 0) assert.ok(hp(gathering) - hp(updated) > weakDamage);
    if (hp(updated) > 0) assert.equal(materialCount(await getInventory(), 'oak-wood'), beforeHits);
    gathering = updated;
  }
  assert.equal(hp(gathering), 0);
  await run(gathering, nextHit, 400);
  assert.equal(materialCount(await getInventory(), 'oak-wood'), beforeHits + 2);

  const flask = (await inventory.receive(heroId, 'clay-flask', 1, randomUUID())).itemIds[0];
  const spareFlask = (await inventory.receive(heroId, 'clay-flask', 1, randomUUID())).itemIds[0];
  const fill: HomeBaseAction = { type: 'fill', instanceId: flask, position: water.position, player: { x: 14.5, y: 1, z: 14.5 } };
  await run(gathering, { ...fill, position: tree.position }, 400);
  const fillCommand = { operationId: randomUUID(), expectedRevision: gathering.revision, action: fill };
  const filled = await apply(fillCommand);
  assert.deepEqual(await apply(fillCommand), filled);
  const filledBag = await getInventory();
  assert.equal(filledBag.items.some(entry => entry.id === flask), false);
  assert.ok(filledBag.items.some(entry => entry.id === spareFlask && entry.quantity === 1));
  assert.equal(materialCount(filledBag, 'water-flask'), 1);

  const stackId = (await inventory.receive(heroId, 'flint', 3, randomUUID())).itemIds[0];
  const footCell = { x: 16, y: 1, z: 16 };
  const drop: HomeBaseAction = { type: 'drop', instanceId: stackId, quantity: 2, position: footCell, player: homeBasePlot.spawn };
  await run(filled, { ...drop, position: { x: 17, y: 1, z: 16 } }, 400);
  const beforeDropAt = Date.now();
  const dropCommand: HomeBaseCommand = {
    operationId: randomUUID(), expectedRevision: filled.revision,
    action: { ...drop, position: { ...footCell, y: 2 }, player: { ...homeBasePlot.spawn, y: 2 } },
  };
  const dropped = await apply(dropCommand);
  assert.deepEqual(await apply(dropCommand), dropped);
  const ground = dropped.drops[0];
  assert.ok(ground.expiresAt >= beforeDropAt + homeBaseDropMs && ground.expiresAt <= Date.now() + homeBaseDropMs);
  assert.equal(ground.itemId, 'flint');
  assert.equal(ground.quantity, 2);
  assert.deepEqual(ground.position, footCell);
  assert.equal((await getInventory()).items.find(entry => entry.id === stackId)?.quantity, 1);
  const pickup: HomeBaseAction = { type: 'pickup', dropId: ground.id, position: footCell, player: homeBasePlot.spawn };
  await run(dropped, { ...pickup, position: { x: 17, y: 1, z: 16 } }, 400);
  const pickupCommand = { operationId: randomUUID(), expectedRevision: dropped.revision, action: pickup };
  const pickedUp = await apply(pickupCommand);
  assert.deepEqual(await apply(pickupCommand), pickedUp);
  assert.deepEqual(pickedUp.drops, []);
  assert.equal(materialCount(await getInventory(), 'flint'), materialCount(filledBag, 'flint') + 3);
  await run(pickedUp, pickup, 400);

  const quality = (await getInventory()).items.find(entry => entry.inventoryId === heroId && entry.quality?.version === 1)!;
  const qualityDrop: HomeBaseAction = { ...drop, instanceId: quality.id, quantity: 1 };
  const droppedQuality = await run(pickedUp, qualityDrop);
  await request(`/item-instances/${quality.id}`, undefined, 404);
  const bagAfterDrop = await getInventory();
  const primary = bagAfterDrop.inventories.find(entry => entry.primary)!;
  const free = primary.capacity - bagAfterDrop.items.filter(entry => entry.inventoryId === primary.id && !entry.equippedSlot).length;
  const filler = await inventory.receive(heroId, 'mining-pick', free, randomUUID());
  const pickQualityCommand: HomeBaseCommand = {
    operationId: randomUUID(), expectedRevision: droppedQuality.revision,
    action: { ...pickup, dropId: droppedQuality.drops[0].id },
  };
  await apply(pickQualityCommand, 400);
  assert.deepEqual(await getBase(), droppedQuality);
  await inventory.execute({ type: 'delete', instanceId: filler.itemIds[0], quantity: 1 }, randomUUID());
  const pickedQuality = await apply(pickQualityCommand);
  assert.deepEqual((await getInventory()).items.find(entry => entry.id === quality.id), quality);

  const toExpire = await run(pickedQuality, { ...drop, quantity: 1 });
  const expiredDrop = toExpire.drops[0];
  expiredDrop.expiresAt = Date.now() - 1;
  await db.updateTable('home_bases').set({ data: JSON.stringify(toExpire) }).where('character_id', '=', heroId).execute();
  await db.updateTable('inventory_ground_items').set({ expires_at: new Date(expiredDrop.expiresAt) }).where('id', '=', expiredDrop.id).execute();
  assert.deepEqual((await getBase()).drops, []);
  await run(toExpire, { ...pickup, dropId: expiredDrop.id }, 400);
  const saved = await run(toExpire, qualityDrop);
  assert.equal(await db.selectFrom('inventory_ground_items').select('id').where('id', '=', expiredDrop.id).executeTakeFirst(), undefined);
  return { path, invPath, snapshot: saved, chestId: chest.inventoryId, storedItemId: item.id, droppedItem: quality };
}
