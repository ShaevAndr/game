import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { Db } from 'mongodb';
import { generateHomeBaseTerrain, homeBaseDropMs, homeBaseFeatures, homeBasePlot, homeBaseTerrainReader, homeBaseTreasure,
  sameVoxel, type HomeBaseAction, type HomeBaseBuild, type HomeBaseCommand, type HomeBaseSeason, type HomeBaseState,
  type HomeBaseTerrain, type HomeBaseView, type InventoryView, type RecipeIngredient, type VoxelPosition } from '@game/core';
import { Database } from '../../src/infrastructure/database/database.service';
import { InventoryService } from '../../src/modules/inventory/application/inventory.service';

type Request = <T>(path: string, body?: object, status?: number, method?: string) => Promise<T>;

export async function verifyHomeBase(app: INestApplication, request: Request, heroId: string, origin: string, token: string) {
  const path = `/characters/${heroId}/home-base`;
  const invPath = `/characters/${heroId}/inventories`;
  const getInventory = () => request<InventoryView>(invPath);
  const getBase = () => request<HomeBaseView>(path);
  const apply = (command: HomeBaseCommand, status = 201) => request<HomeBaseView>(path + '/actions', command, status);
  const command = (snapshot: HomeBaseView, action: HomeBaseAction): HomeBaseCommand =>
    ({ operationId: randomUUID(), expectedRevision: snapshot.revision, action });
  const run = (snapshot: HomeBaseView, action: HomeBaseAction, status = 201) =>
    apply(command(snapshot, action), status);
  const strike = (snapshot: HomeBaseView, position: VoxelPosition, instanceId: string, player = homeBasePlot.spawn): HomeBaseCommand =>
    command(snapshot, { type: 'hit', position, player, instanceId });
  const place = (kind: HomeBaseBuild, y: number, z: number, expectedRevision: number): HomeBaseCommand => ({
    operationId: randomUUID(), expectedRevision,
    action: { type: 'place', kind, position: { x: 18, y, z }, player: homeBasePlot.spawn },
  });
  const db = app.get(Database).sql;
  const readState = async () => (await db.selectFrom('home_bases').select('data').where('character_id', '=', heroId)
    .executeTakeFirstOrThrow()).data;
  const writeState = (state: HomeBaseState) => db.updateTable('home_bases').set({ data: JSON.stringify(state) })
    .where('character_id', '=', heroId).execute();
  const setLastHitAt = async (lastHitAt: number) => writeState({ ...await readState(), lastHitAt });
  const readyHit = async (strike: HomeBaseCommand) => {
    await setLastHitAt(0);
    return apply(strike);
  };
  const reject = async (body: object, message: RegExp) => {
    const response = await request<{ message: string }>(path + '/actions', body, 400);
    assert.match(response.message, message);
  };
  const structureHp = (snapshot: HomeBaseView, position: VoxelPosition) => {
    const target = snapshot.objects.find(object => sameVoxel(object.position, position));
    return target?.kind !== 'herb' ? target?.hp : undefined;
  };
  const prepareFinalHit = async (snapshot: HomeBaseView, position: VoxelPosition, instanceId: string, damage: number) => {
    let remaining = snapshot;
    for (let hp = structureHp(remaining, position)!; hp > damage; hp -= damage) {
      remaining = await readyHit(strike(remaining, position, instanceId));
      assert.equal(structureHp(remaining, position), hp - damage);
    }
    return remaining;
  };
  const inventory = app.get(InventoryService);
  for (const [itemId, quantity] of [['flint', 4], ['oak-wood', 4], ['tree-resin', 5], ['healing-herb', 1]] as const) {
    await inventory.receive(heroId, itemId, quantity, randomUUID());
  }

  assert.deepEqual(await getBase(), { revision: 0, objects: [], drops: [], terrainChanges: [],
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
  const floor = winner.action.position;
  const upper = { ...floor, y: 2 };
  const built = await getBase();
  assert.equal(built.revision, 1);
  assert.deepEqual(built.objects, [{ position: floor, kind: 'masonry', hp: 40 }]);
  // Existing placed objects keep full health when reading a saved scene without an hp field.
  await writeState({ ...await readState(), objects: [{ kind: 'masonry', position: floor }] });
  assert.deepEqual(await getBase(), built);
  assert.deepEqual(await apply(winner), built);
  await apply({ ...winner, action: { ...winner.action, position: { x: 18, y: 1, z: 15 } } }, 409);

  const materialCount = (view: InventoryView, itemId: string) => view.items
    .filter(item => item.itemId === itemId && item.inventoryId === heroId).reduce((sum, item) => sum + item.quantity, 0);
  const afterStone = await getInventory();
  assert.equal(materialCount(afterStone, 'flint'), materialCount(before, 'flint') - 2);
  assert.equal(materialCount(afterStone, 'tree-resin'), materialCount(before, 'tree-resin') - 1);

  const stacked = await apply(place('masonry', 2, winner.action.position.z, 1));
  assert.equal(stacked.objects.length, 2);
  const withChest = await apply(place('chest', 1, 16, 2));
  const chest = withChest.objects.find(object => object.kind === 'chest');
  assert.ok(chest);
  const bags = await getInventory();
  assert.ok(bags.inventories.some(container => container.id === chest.inventoryId && container.capacity === 24));
  const item = bags.items.find(entry => entry.inventoryId === heroId && entry.itemId === 'woodcutting-axe');
  assert.ok(item);
  const pick = bags.items.find(entry => entry.itemId === 'mining-pick' && entry.inventoryId === heroId);
  assert.ok(pick);
  await request('/inventory-transfers', { operationId: randomUUID(), instanceId: item.id, targetInventoryId: chest.inventoryId, quantity: 1 });
  const axe = (await inventory.receive(heroId, 'woodcutting-axe', 1, randomUUID())).itemIds[0];
  await reject(strike(withChest, chest.position, axe), /освободите сундук/i);
  assert.equal((await getInventory()).items.find(entry => entry.id === item.id)?.inventoryId, chest.inventoryId);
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
  await reject(strike(planted, herb.position, axe), /нет цели для удара/i);

  // Advance the persisted crop clock in the fixture without waiting five minutes.
  const state = await readState();
  const growing = state.objects.find(object => object.kind === 'herb');
  assert.ok(growing);
  growing.readyAt = Date.now() - 1;
  await writeState(state);
  const beforeHarvest = await getInventory();
  const harvested = await apply(harvest);
  assert.deepEqual(await apply(harvest), harvested);
  assert.equal(materialCount(await getInventory(), 'healing-herb'), materialCount(beforeHarvest, 'healing-herb') + 2);
  assert.ok(harvested.objects.every(object => object.kind !== 'herb'));

  const scene = await request<{ builds: { kind: string; maxHp?: number; preferredToolClassId?: string }[];
    features: typeof homeBaseFeatures; waterIngredientItemId: string; plot: typeof homeBasePlot;
    terrain: HomeBaseTerrain }>(path + '/scene');
  assert.deepEqual(scene.features, homeBaseFeatures);
  assert.deepEqual(scene.plot, homeBasePlot);
  assert.deepEqual(scene.terrain, generateHomeBaseTerrain(heroId));
  assert.equal(scene.waterIngredientItemId, 'clay-flask');
  assert.deepEqual(scene.builds.map(({ kind, maxHp, preferredToolClassId }) => [kind, maxHp, preferredToolClassId]), [
    ['masonry', 40, 'pickaxe'], ['planks', 30, 'axe'], ['chest', 30, 'axe'], ['herb', undefined, undefined],
  ]);
  const tree = scene.features[0];
  const water = scene.features.find(feature => feature.kind === 'water')!;
  await reject({ ...strike(harvested, floor, pick.id), action: { type: 'remove', position: floor, player: homeBasePlot.spawn } }, /action.type/i);
  await reject(command(harvested, { type: 'pickup', position: floor, player: homeBasePlot.spawn, dropId: randomUUID() }), /нет предмета/i);
  await reject(strike(harvested, floor, pick.id), /мешает препятствие/i);
  await reject(strike(harvested, upper, item.id), /инструмент в основном рюкзаке/i);
  assert.deepEqual(await getBase(), harvested);

  const beforeSalvage = await getInventory();
  const weakStrike = strike(harvested, upper, axe);
  const chippedStone = await apply(weakStrike);
  const weakStoneDamage = 40 - structureHp(chippedStone, upper)!;
  assert.ok(weakStoneDamage > 0 && weakStoneDamage < 40);
  assert.deepEqual(await apply(weakStrike), chippedStone);
  // A single server timer throttles a hit on any target after striking a structure.
  await setLastHitAt(Date.now() + 1000);
  await reject(strike(chippedStone, tree.position, axe), /следующего удара/i);
  const strongStone = await readyHit(strike(chippedStone, upper, pick.id));
  const damage = structureHp(chippedStone, upper)! - structureHp(strongStone, upper)!;
  assert.ok(damage > weakStoneDamage);
  const weakenedStone = await prepareFinalHit(strongStone, upper, pick.id, damage);
  assert.deepEqual(await getInventory(), beforeSalvage);
  const shatterStone = strike(weakenedStone, upper, pick.id);
  const removedStone = await readyHit(shatterStone);
  assert.equal(structureHp(removedStone, upper), undefined);
  assert.deepEqual(await apply(shatterStone), removedStone);
  const afterSalvage = await getInventory();
  assert.equal(materialCount(afterSalvage, 'flint'), materialCount(beforeSalvage, 'flint') + 1);
  assert.equal(materialCount(afterSalvage, 'tree-resin'), materialCount(beforeSalvage, 'tree-resin'));

  const damagedFloor = await readyHit(strike(removedStone, floor, axe));
  assert.equal(structureHp(damagedFloor, floor), 40 - weakStoneDamage);
  await inventory.receive(heroId, 'oak-wood', 6, randomUUID());
  const putSupport = place('planks', 1, 15, damagedFloor.revision);
  const supported = await apply(putSupport);
  const stackedChest = await apply(place('chest', 2, 15, supported.revision));
  const emptyChest = stackedChest.objects.find(entry => entry.kind === 'chest' && entry.position.y === 2);
  assert.ok(emptyChest?.kind === 'chest');
  // From this side the ray reaches the support without first crossing the chest.
  await reject(strike(stackedChest, putSupport.action.position, axe, { x: 18.5, y: 1, z: 12.5 }), /служит опорой/i);
  assert.deepEqual(await getBase(), stackedChest);

  const injuredChest = await prepareFinalHit(stackedChest, emptyChest.position, axe, damage);
  const beforeRemoval = await getInventory();
  const shatterChest = strike(injuredChest, emptyChest.position, axe);
  const backpack = beforeRemoval.inventories.find(entry => entry.primary)!;
  const occupied = beforeRemoval.items.filter(entry => entry.inventoryId === backpack.id && !entry.equippedSlot).length;
  assert.equal(materialCount(beforeRemoval, 'oak-wood'), 0);
  // Reduce the isolated backpack to its occupied slots to force salvage to require a new slot.
  await db.updateTable('inventories').set({ capacity: occupied }).where('id', '=', backpack.id).execute();
  try {
    await setLastHitAt(0);
    await reject(shatterChest, /рюкзак заполнен/i);
    assert.deepEqual(await getBase(), injuredChest);
    const rolledBack = await getInventory();
    assert.ok(rolledBack.inventories.some(entry => entry.id === emptyChest.inventoryId));
    assert.equal(materialCount(rolledBack, 'oak-wood'), 0);
  } finally {
    await db.updateTable('inventories').set({ capacity: backpack.capacity }).where('id', '=', backpack.id).execute();
  }

  const removedChest = await apply(shatterChest);
  assert.deepEqual(await apply(shatterChest), removedChest);
  assert.deepEqual(removedChest.objects, supported.objects);
  const afterRemoveChest = await getInventory();
  assert.equal(afterRemoveChest.inventories.some(entry => entry.id === emptyChest.inventoryId), false);
  assert.equal(materialCount(afterRemoveChest, 'oak-wood'), 2);
  assert.equal(materialCount(afterRemoveChest, 'tree-resin'), materialCount(beforeRemoval, 'tree-resin'));

  const weakenedSupport = await prepareFinalHit(removedChest, putSupport.action.position, axe, damage);
  const salvaged = await readyHit(strike(weakenedSupport, putSupport.action.position, axe));
  assert.deepEqual(salvaged.objects, damagedFloor.objects);
  const afterRemoveSupport = await getInventory();
  assert.equal(materialCount(afterRemoveSupport, 'oak-wood'), 3);
  assert.equal(materialCount(afterRemoveSupport, 'tree-resin'), materialCount(afterRemoveChest, 'tree-resin'));

  const hit = { type: 'hit', position: tree.position, player: homeBasePlot.spawn, instanceId: pick.id } as const;
  const firstHit = command(salvaged, hit);
  await run(salvaged, { ...hit, player: { x: 1.5, y: 1, z: 1.5 } }, 400);
  await run(salvaged, { ...hit, instanceId: item.id }, 400);
  const beforeHits = materialCount(await getInventory(), 'oak-wood');
  let gathering = await readyHit(firstHit);
  const hp = (view: HomeBaseView) => view.features.find(feature => feature.id === tree.id)!.hp;
  const weakDamage = tree.maxHp - hp(gathering);
  assert.ok(weakDamage > 0 && hp(gathering) > 0);
  assert.deepEqual(await apply(firstHit), gathering);
  assert.equal(materialCount(await getInventory(), 'oak-wood'), beforeHits);

  const nextHit = { ...hit, instanceId: axe };
  await setLastHitAt(Date.now() + 1000);
  await run(gathering, nextHit, 400);
  for (let count = 0; count < tree.maxHp && hp(gathering) > 0; count++) {
    const updated = await readyHit(command(gathering, nextHit));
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

  const surface = { x: 18, y: 0, z: 14 };
  const shaftPlayer = { x: 18, y: 1, z: 14 };
  await setLastHitAt(0);
  await reject(strike(filled, surface, axe, shaftPlayer), /нужна кирка/i);
  await reject(strike(filled, { x: 16, y: 0, z: 16 }, pick.id), /вход на базу/i);
  const digSurface = strike(filled, surface, pick.id, shaftPlayer);
  const openShaft = await apply(digSurface);
  assert.deepEqual(openShaft.terrainChanges, [{ position: surface, hp: 0 }]);
  assert.deepEqual(await apply(digSurface), openShaft);
  await apply(strike(filled, { ...surface, z: 13 }, pick.id, shaftPlayer), 409);

  // The hero spans 1.2 cells, so a shaft needs two cells of clearance on both axes.
  let widenedShaft = openShaft;
  for (const [x, z] of [[17, 14], [18, 13], [17, 13]]) {
    widenedShaft = await readyHit(strike(widenedShaft, { x, y: 0, z }, pick.id, shaftPlayer));
  }
  const soil = { ...surface, y: -1 };
  const belowSurface = { ...shaftPlayer, y: 0 };
  const chippedSoil = await readyHit(strike(widenedShaft, soil, pick.id, belowSurface));
  assert.deepEqual(chippedSoil.terrainChanges.find(entry => sameVoxel(entry.position, soil)), { position: soil, hp: 2 });
  assert.deepEqual(await getBase(), chippedSoil);
  const openedSoil = await readyHit(strike(chippedSoil, soil, pick.id, belowSurface));
  assert.ok(openedSoil.terrainChanges.some(entry => sameVoxel(entry.position, soil) && entry.hp === 0));
  assert.equal(materialCount(await getInventory(), 'peat'), materialCount(filledBag, 'peat') + 5);

  const terrainAt = homeBaseTerrainReader(scene.terrain);
  const cave = scene.terrain.cells.find(({ position, kind }) => kind === 'treasure'
    && !terrainAt({ ...position, x: position.x - 2 }));
  assert.ok(cave);
  const cavePlayer = { x: cave.position.x - 1.5, y: cave.position.y, z: cave.position.z + .5 };
  const openTreasure = command(openedSoil, { type: 'open-treasure', position: cave.position, player: cavePlayer });
  const beforeTreasure = await getInventory();
  const treasureCapacity = beforeTreasure.inventories.find(entry => entry.primary)!.capacity;
  const filledSlots = beforeTreasure.items.filter(entry => entry.inventoryId === heroId && !entry.equippedSlot).length;
  await db.updateTable('inventories').set({ capacity: filledSlots }).where('id', '=', heroId).execute();
  try {
    await reject(openTreasure, /рюкзак заполнен/i);
    assert.deepEqual(await getBase(), openedSoil);
  } finally {
    await db.updateTable('inventories').set({ capacity: treasureCapacity }).where('id', '=', heroId).execute();
  }
  const treasure = await apply(openTreasure);
  assert.ok(treasure.terrainChanges.some(entry => sameVoxel(entry.position, cave.position) && entry.hp === 0));
  assert.deepEqual(await apply(openTreasure), treasure);
  await reject(command(treasure, openTreasure.action), /нет закрытого тайника/i);
  const afterTreasure = await getInventory();
  for (const { itemId, quantity } of homeBaseTreasure) {
    assert.equal(materialCount(afterTreasure, itemId), materialCount(beforeTreasure, itemId) + quantity);
  }

  const stackId = (await inventory.receive(heroId, 'flint', 3, randomUUID())).itemIds[0];
  const footCell = { x: 16, y: 1, z: 16 };
  const drop: HomeBaseAction = { type: 'drop', instanceId: stackId, quantity: 2, position: footCell, player: homeBasePlot.spawn };
  await run(treasure, { ...drop, position: { x: 17, y: 1, z: 16 } }, 400);
  const beforeDropAt = Date.now();
  const dropCommand: HomeBaseCommand = {
    operationId: randomUUID(), expectedRevision: treasure.revision,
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
  await reject(strike(dropped, footCell, axe), /нет цели для удара/i);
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
  assert.equal(structureHp(saved, floor), 40 - weakStoneDamage);
  assert.equal(await db.selectFrom('inventory_ground_items').select('id').where('id', '=', expiredDrop.id).executeTakeFirst(), undefined);
  return { path, invPath, snapshot: saved, chestId: chest.inventoryId, storedItemId: item.id, droppedItem: quality };
}

interface BaseScene {
  season?: HomeBaseSeason;
  plot: typeof homeBasePlot;
  terrain: HomeBaseTerrain;
  builds: { kind: HomeBaseBuild; ingredients: RecipeIngredient[]; maxHp?: number }[];
}

export async function verifySeasonalHomeBase(app: INestApplication, request: Request, heroId: string, catalog: Db) {
  const path = `/characters/${heroId}/home-base`;
  const seasonQuery = (season?: HomeBaseSeason) => season ? `?season=${season}` : '';
  const getBase = (season?: HomeBaseSeason) => request<HomeBaseView>(path + seasonQuery(season));
  const getScene = (season?: HomeBaseSeason) => request<BaseScene>(path + '/scene' + seasonQuery(season));
  const getInventory = () => request<InventoryView>(`/characters/${heroId}/inventories`);
  const apply = (command: HomeBaseCommand) => request<HomeBaseView>(path + '/actions', command);
  const inventory = app.get(InventoryService);
  const stock = (view: InventoryView, itemId: string) => view.items
    .filter(item => item.inventoryId === heroId && item.itemId === itemId && !item.equippedSlot)
    .reduce((sum, item) => sum + item.quantity, 0);

  const blocks = catalog.collection('homeBaseBlocks');
  const ingredients = [{ itemId: 'flint', quantity: 3 }, { itemId: 'tree-resin', quantity: 1 }];
  const customized = await blocks.updateOne({ kind: 'basalt' }, { $set: { 'build.ingredients': ingredients } });
  assert.equal(customized.modifiedCount, 1);
  const classic = await getBase();
  const classicScene = await getScene();
  const summer = await getScene('summer');
  const winter = await getScene('winter');
  assert.equal(summer.season, 'summer');
  assert.equal(winter.season, 'winter');
  assert.deepEqual(summer.plot, winter.plot);
  assert.notDeepEqual(summer.terrain.cells, winter.terrain.cells);
  const emptySeason = { revision: 0, objects: [], drops: [], terrainChanges: [], features: [] };
  assert.deepEqual(await getBase('summer'), emptySeason);
  assert.deepEqual(await getBase('winter'), emptySeason);

  const recipe = summer.builds.find(build => build.kind === 'basalt');
  assert.ok(recipe);
  assert.deepEqual(recipe.ingredients, ingredients);
  assert.deepEqual(winter.builds.find(build => build.kind === recipe.kind), recipe);
  assert.ok(!classicScene.builds.some(build => build.kind === recipe.kind));
  const supply = async () => {
    const backpack = await getInventory();
    for (const { itemId, quantity } of recipe.ingredients) {
      const missing = quantity - stock(backpack, itemId);
      if (missing > 0) await inventory.receive(heroId, itemId, missing, randomUUID());
    }
  };
  await supply();
  assert.equal(summer.plot.blockSizeMeters, .75);
  assert.equal(winter.plot.blockSizeMeters, summer.plot.blockSizeMeters);
  assert.deepEqual(summer.plot.size, { x: 64, y: 36, z: 64 });
  assert.deepEqual(winter.plot.size, summer.plot.size);
  assert.equal(summer.terrain.subdivision, 2);
  const spawn = summer.plot.spawn;
  const player = { ...spawn, z: spawn.z + 2 };
  // The cave entrance has clear cells and rock support in both seasons.
  const entrance = { x: Math.floor(spawn.x), y: Math.floor(spawn.y) - 1, z: Math.floor(spawn.z) + 3 };
  const source = { ...entrance, x: entrance.x + 1 };
  const placement = { ...source, y: source.y + 1 };
  const place = { type: 'place', kind: recipe.kind, position: placement, player } as const;
  const summerPlace: HomeBaseCommand = { operationId: randomUUID(), season: 'summer', expectedRevision: 0,
    action: { ...place, source } };
  const missingSource = await request<{ message: string }>(path + '/actions', { ...summerPlace, action: place }, 400);
  assert.match(missingSource.message, /action.source/i);
  const summerBuilt = await apply(summerPlace);
  assert.equal(summerBuilt.revision, 1);
  assert.deepEqual(summerBuilt.objects, [{ kind: recipe.kind, position: placement, hp: recipe.maxHp }]);
  const spent = await getInventory();
  for (const { itemId } of recipe.ingredients) assert.equal(stock(spent, itemId), 0);
  assert.deepEqual(await apply(summerPlace), summerBuilt);
  await request(path + '/actions', { ...summerPlace, operationId: randomUUID() }, 409);
  assert.deepEqual(await getBase('winter'), emptySeason);

  const winterPlace = { ...summerPlace, season: 'winter' } satisfies HomeBaseCommand;
  await request(path + '/actions', winterPlace, 409);
  const winterRetry = { ...winterPlace, operationId: randomUUID() };
  const shortage = await request<{ message: string }>(path + '/actions', winterRetry, 400);
  assert.match(shortage.message, /недостаточно материала/i);
  assert.deepEqual(await getBase('winter'), emptySeason);
  assert.deepEqual(await getInventory(), spent);
  await supply();
  const winterBuilt = await apply(winterRetry);
  assert.deepEqual(winterBuilt, summerBuilt);
  const backpack = await getInventory();
  for (const { itemId } of recipe.ingredients) assert.equal(stock(backpack, itemId), 0);
  const pick = backpack.items.find(item => item.inventoryId === heroId && item.itemId === 'mining-pick');
  assert.ok(pick);

  const hit = async (scene: BaseScene, position: VoxelPosition, built: HomeBaseView) => {
    const initial = homeBaseTerrainReader(scene.terrain)(position);
    assert.ok(initial, 'expected terrain below the target');
    const edited = await apply({ operationId: randomUUID(), season: scene.season, expectedRevision: built.revision,
      action: { type: 'hit', position, player, instanceId: pick.id } });
    assert.equal(edited.revision, built.revision + 1);
    assert.deepEqual(edited.objects, built.objects);
    assert.equal(edited.terrainChanges.length, 1);
    const [change] = edited.terrainChanges;
    assert.deepEqual(change.position, position);
    assert.ok(change.hp > 0 && change.hp < initial.maxHp);
    return edited;
  };
  const summerEdited = await hit(summer, entrance, summerBuilt);
  assert.deepEqual(await getBase('winter'), winterBuilt);
  assert.deepEqual(await getBase('summer'), summerEdited);
  const winterEdited = await hit(winter, { ...entrance, x: entrance.x - 1 }, winterBuilt);
  assert.deepEqual(await getBase('summer'), summerEdited);
  assert.deepEqual(await getBase('winter'), winterEdited);
  assert.deepEqual(await getBase(), classic);
  assert.deepEqual(await getScene(), classicScene);

  // Change the live catalog so regenerating the terrain on restart would fail the scene comparison.
  const updated = await blocks.updateMany(
    { kind: { $in: ['grass', 'snowy-grass'] } }, { $set: { color: '#010203' } },
  );
  assert.equal(updated.modifiedCount, 2);

  return async () => {
    assert.deepEqual(await getScene('summer'), summer);
    assert.deepEqual(await getScene('winter'), winter);
    assert.deepEqual(await getBase('summer'), summerEdited);
    assert.deepEqual(await getBase('winter'), winterEdited);
    assert.deepEqual(await getBase(), classic);
    assert.deepEqual(await getScene(), classicScene);
    assert.deepEqual(await apply(summerPlace), summerEdited);
    assert.deepEqual(await getInventory(), backpack);
  };
}
