import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applySupply, effortForHit, supplyRecipes, advanceMonsters, applyWorldCommand, worldDaylight, worldDayDurationMs, findWorldRecipe, canStandInWorld, worldVoxel, createVoxelWorld, defaultWorldSettings, generateWorldMap,
  generateWorldRegion, initialWorldCatalog, itemDefinitionSchema, seedContent, validateWorldCatalog,
  resolveWorldTool, voxelNeighbors, insideRegion, worldBlockAt, worldCommandSchema, worldRegionSolid, worldSettingsSchema, worldView, writeWorldBlock, waterFillingRecipe,
  type InventoryState, type ItemDefinition, type VoxelPosition, type VoxelWorld, type WorldAction, type WorldActor, type WorldMonster, type WorldRecipePermit, type WorldTool,
} from '../src';

const actor: WorldActor = { playerId: 'player', characterId: 'hero', partyId: 'party', membershipId: 'membership', isLeader: true };
const member: WorldActor = { ...actor, playerId: 'other-player', characterId: 'other-hero', membershipId: 'other-membership', isLeader: false };
const operationId = '00000000-0000-4000-8000-000000000001';
const toolId = '00000000-0000-4000-8000-000000000002';
const axe: WorldTool = { instanceId: toolId, ownerCharacterId: actor.characterId, toolClassId: 'axe', power: 100, usedAt: 0 };
const shovel: WorldTool = { ...axe, toolClassId: 'shovel' };
const pickaxe: WorldTool = { ...axe, toolClassId: 'pickaxe' };
const settings = () => ({ ...structuredClone(defaultWorldSettings), regionSize: { x: 16, y: 16, z: 16 },
  minGroundHeight: 5, maxGroundHeight: 5, treeChanceBps: 0 });
const gatherers = () => [actor, member].map(who => ({ playerId: who.playerId, characterId: who.characterId, xp: 0 }));
const create = (seed = 31415) => createVoxelWorld({ id: 'world', partyId: actor.partyId, seed, catalog: initialWorldCatalog, settings: settings(), items: seedContent.items, gatherers: gatherers() });
const command = (state: VoxelWorld, action: WorldAction, who = actor, tool?: WorldTool) =>
  applyWorldCommand(state, { operationId, expectedRevision: state.revision, action }, who, tool ? { ...tool, usedAt: state.revision * 300 } : undefined, undefined, undefined, action.type === 'move' ? { usedAt: state.revision * 300 } : undefined);
const enter = () => command(create(), { type: 'enter' }).state;
const floor = (state: VoxelWorld): VoxelPosition => ({ ...worldVoxel(state.location!.position!), y: Math.floor(state.location!.position!.y) - 1 });
const harvest = (state: VoxelWorld, position: VoxelPosition, tool: WorldTool, who = actor) =>
  command(state, { type: 'harvest', position, toolInstanceId: tool.instanceId }, who, tool);
const currentRegion = (state: VoxelWorld) => state.regions.find(region => region.cellId === state.location!.cellId)!;

test('world catalog validates references, drops, classes, foundation and generation budgets', () => {
  validateWorldCatalog(initialWorldCatalog, defaultWorldSettings, seedContent.items);
  for (const alter of [
    (catalog: typeof initialWorldCatalog) => { catalog.blocks.push(structuredClone(catalog.blocks[0])); },
    (catalog: typeof initialWorldCatalog) => { catalog.biomes[0].surfaceBlockId = 'missing'; },
    (catalog: typeof initialWorldCatalog) => { catalog.blocks[1].harvest!.allowedToolClassIds = ['missing']; },
    (catalog: typeof initialWorldCatalog) => { catalog.blocks[1].harvest!.drops[0].itemId = 'missing'; },
    (catalog: typeof initialWorldCatalog) => { catalog.blocks[1].harvest!.drops[0].chanceBps = 10001; },
    (catalog: typeof initialWorldCatalog) => { catalog.blocks[1].harvest!.drops[0].quantity = 25; },
    (catalog: typeof initialWorldCatalog) => { catalog.foundationBlockId = 'soil'; },
    (catalog: typeof initialWorldCatalog) => { catalog.foundationBlockId = 'water'; },
    (catalog: typeof initialWorldCatalog) => { catalog.biomes[0].relief!.waterBlockId = 'stone'; },
    (catalog: typeof initialWorldCatalog) => { catalog.biomes[0].trees[0].height = 8; },
    (catalog: typeof initialWorldCatalog) => { catalog.biomes[0].veins[0].minDepth = 6; },
  ]) {
    const catalog = structuredClone(initialWorldCatalog); alter(catalog);
    assert.throws(() => validateWorldCatalog(catalog, defaultWorldSettings, seedContent.items));
  }
  assert.equal(worldSettingsSchema.safeParse({ ...defaultWorldSettings, regionSize: { x: 64, y: 64, z: 64 } }).success, false);
  assert.equal(worldSettingsSchema.safeParse({ ...defaultWorldSettings, minGroundHeight: 0 }).success, false);
  assert.equal(worldSettingsSchema.safeParse({ ...defaultWorldSettings, chunkSize: { x: 64, y: 8, z: 8 } }).success, false);
  assert.throws(() => createVoxelWorld({ ...create(), seed: -1, items: seedContent.items }));
});

test('item class is preserved by content parsing and is independent of the inventory group', () => {
  const item = itemDefinitionSchema.parse({ ...seedContent.items.find(item => item.id === 'woodcutting-axe')!, groupId: 'custom-tools' });
  assert.equal(item.toolClassId, 'axe'); assert.equal(item.groupId, 'custom-tools');
  assert.equal(itemDefinitionSchema.safeParse({ ...item, toolClassId: 'invalid class' }).success, false);
  assert.throws(() => validateWorldCatalog(initialWorldCatalog, defaultWorldSettings, [{ ...item, toolClassId: 'unknown' }]));
});

test('tool class comes from the owned backpack instance and unavailable tools are rejected', () => {
  const inventory: InventoryState = { ownerId: actor.characterId,
    inventories: [{ id: 'bag', ownerId: actor.characterId, name: 'Рюкзак', primary: true, capacity: 50 }],
    items: [{ id: toolId, itemId: 'woodcutting-axe', ownerId: actor.characterId, inventoryId: 'bag', quantity: 1, equippedSlot: null }],
  };
  assert.deepEqual(resolveWorldTool(inventory, toolId, seedContent.items, 100), axe);
  for (const changes of [{ ownerId: 'stranger' }, { inventoryId: null }, { equippedSlot: 'main-hand' }, { quantity: 0 }, { itemId: 'oak-wood' }]) {
    const unavailable = structuredClone(inventory); Object.assign(unavailable.items[0], changes);
    assert.throws(() => resolveWorldTool(unavailable, toolId, seedContent.items), /инструмент/);
  }
  assert.throws(() => resolveWorldTool(inventory, 'missing', seedContent.items), /инструмент/);
});

test('generation is deterministic, detached from content edits and independent of visit order', () => {
  const world = create(); const before = structuredClone(world);
  const a = generateWorldRegion(world.seed, world.map, '0:0', world.catalog, world.settings);
  generateWorldRegion(world.seed, world.map, '1:0', world.catalog, world.settings);
  assert.deepEqual(generateWorldRegion(world.seed, [...world.map].reverse(), '0:0', world.catalog, world.settings), a);
  assert.notDeepEqual(generateWorldRegion(world.seed + 1, world.map, '0:0', world.catalog, world.settings).chunks, a.chunks);
  assert.deepEqual(world, before);
  const catalog = structuredClone(initialWorldCatalog), config = settings();
  const detached = createVoxelWorld({ id: 'world', partyId: 'party', seed: 10, catalog, settings: config, items: seedContent.items });
  catalog.blocks[1].color = '#000000'; config.regionSize.x = 64;
  assert.notEqual(detached.catalog.blocks[1].color, '#000000'); assert.equal(detached.settings.regionSize.x, 16);
});

test('macro generation uses biome weights and region seed includes surrounding environments', () => {
  const catalog = structuredClone(initialWorldCatalog);
  catalog.biomes.push({ ...structuredClone(catalog.biomes[0]), id: 'other-forest', name: 'Другой лес', weight: 3 });
  const map = generateWorldMap(1, catalog, defaultWorldSettings);
  assert.ok(map.some(cell => cell.biomeId === 'forest')); assert.ok(map.some(cell => cell.biomeId === 'other-forest'));
  const world = create(), region = generateWorldRegion(world.seed, world.map, '2:2', world.catalog, world.settings);
  const changedMap = structuredClone(world.map); changedMap.find(cell => cell.id === '2:1')!.biomeId = 'other-forest';
  assert.notEqual(generateWorldRegion(world.seed, changedMap, '2:2', catalog, world.settings).seed, region.seed);
});

test('chunks cover configurable dimensions including partial edge chunks without coordinate aliasing', () => {
  const config = { ...settings(), regionSize: { x: 13, y: 17, z: 11 }, chunkSize: { x: 5, y: 6, z: 4 } };
  const world = createVoxelWorld({ id: 'world', partyId: 'party', seed: 11, catalog: initialWorldCatalog, settings: config, items: seedContent.items });
  const region = command(world, { type: 'enter' }).state.regions[0];
  assert.equal(region.chunks.reduce((sum, chunk) => sum + chunk.blocks.length, 0), 13 * 17 * 11);
  assert.ok(canStandInWorld(region, region.spawn));
  for (const chunk of region.chunks) {
    const p = { x: chunk.position.x * config.chunkSize.x, y: chunk.position.y * config.chunkSize.y, z: chunk.position.z * config.chunkSize.z };
    writeWorldBlock(region, p, `marker-${p.x}-${p.y}-${p.z}`);
  }
  for (const chunk of region.chunks) {
    const p = { x: chunk.position.x * config.chunkSize.x, y: chunk.position.y * config.chunkSize.y, z: chunk.position.z * config.chunkSize.z };
    assert.equal(worldBlockAt(region, p), `marker-${p.x}-${p.y}-${p.z}`);
  }
  assert.throws(() => worldBlockAt(region, { x: 13, y: 1, z: 1 }), /пределами/);
  assert.throws(() => worldBlockAt(region, { x: 1.5, y: 1, z: 1 }), /пределами/);
});

test('larger forest regions have dry entries, shallow lakes, alpine peaks, scree and forest resources', () => {
  const encountered = new Set<string>();
  for (let seed = 0; seed < 12; seed++) {
    const world = createVoxelWorld({ id: 'world', partyId: 'party', seed, catalog: initialWorldCatalog, settings: defaultWorldSettings, items: seedContent.items });
    const region = command(world, { type: 'enter' }).state.regions[0];
    assert.deepEqual(region.size, { x: 48, y: 28, z: 48 });
    assert.ok(canStandInWorld(region, region.spawn));
    assert.equal(worldBlockAt(region, region.spawn), null);
    const waterColumns = new Map<string, number[]>();
    for (let z = 0; z < region.size.z; z++) for (let x = 0; x < region.size.x; x++) {
      assert.equal(worldBlockAt(region, { x, y: 0, z }), 'bedrock');
      for (let y = 1; y < region.size.y; y++) {
        if (worldBlockAt(region, { x, y, z }) !== 'water') continue;
        const key = `${x}:${z}`;
        const water = waterColumns.get(key) ?? [];
        water.push(y); waterColumns.set(key, water);
      }
    }
    assert.ok(waterColumns.size > 120);
    for (const depths of waterColumns.values()) {
      assert.ok(depths.length === 1 || depths.length === 2);
      assert.equal(depths.at(-1), defaultWorldSettings.minGroundHeight + 2);
    }
    const blocks = new Set(region.chunks.flatMap(chunk => chunk.palette));
    for (const id of ['water', 'sand', 'clay', 'snow', 'granite', 'scree']) assert.ok(blocks.has(id), `seed ${seed} contains ${id}`);
    for (const chunk of region.chunks) for (const block of chunk.palette) if (block) encountered.add(block);
  }
  assert.ok(encountered.has('oak-trunk')); assert.ok(encountered.has('pine-trunk')); assert.ok(encountered.has('copper-vein'));
});

test('filling a flask requires a reachable water block and a matching permit, then adds only personal cargo', () => {
  const world = enter(), region = currentRegion(world), p = worldVoxel(world.location!.position!);
  const water = { ...p, x: p.x + 2 }, denied = { ...water, x: p.x + 7 };
  region.liquidBlockIds = ['water'];
  writeWorldBlock(region, water, 'water');
  writeWorldBlock(region, denied, 'water');
  assert.equal(worldRegionSolid(region)(water), false);
  const recipe = waterFillingRecipe;
  const permit: WorldRecipePermit = { ownerCharacterId: member.characterId, recipeId: recipe.id,
    materials: [{ ...recipe.ingredients[0], instanceId: toolId, reservationId: operationId }] };
  const fill = (position: VoxelPosition, admission?: WorldRecipePermit) =>
    applyWorldCommand(world, { operationId, expectedRevision: world.revision, action: { type: 'fill', position } },
      member, undefined, undefined, admission);
  assert.throws(() => fill(water), /зарезервированы/);
  assert.throws(() => fill(water, { ...permit, ownerCharacterId: actor.characterId }), /зарезервированы/);
  assert.throws(() => fill(floor(world), permit), /блок воды/);
  assert.throws(() => fill(denied, permit), /недостижима/);
  const wall = { ...p, x: p.x + 1 };
  for (let y = p.y; y < p.y + 4; y++) writeWorldBlock(region, { ...wall, y }, 'stone');
  assert.throws(() => fill(water, permit), /недостижима/);
  for (let y = p.y; y < p.y + 4; y++) writeWorldBlock(region, { ...wall, y }, null);
  const memberCargo = world.gatherers.find(gatherer => gatherer.characterId === member.characterId)!.cargo;
  memberCargo.push({ itemId: 'peat', quantity: world.settings.cargoCapacity });
  assert.throws(() => fill(water, permit), /места в грузе/);
  memberCargo.pop();
  const { state, outcome } = fill(water, permit);
  assert.deepEqual(outcome.loot, [recipe.output]);
  assert.equal(outcome.xpGained, 0);
  assert.deepEqual(currentRegion(state), region);
  assert.equal(state.rngState, world.rngState);
  assert.deepEqual(worldView(state, actor).cargo, []);
  assert.deepEqual(worldView(state, member).cargo, [recipe.output]);
  state.location!.position = { ...water, x: water.x + .5, z: water.z + .5 };
  const wet = worldView(state, member).region!;
  assert.equal(wet.palette.find(block => block.id === 'water')?.liquid, true);
  assert.ok(wet.blocks.some(block => block.blockId === 'water' && block.position.x === water.x));
  assert.deepEqual(command(state, { type: 'collect' }, member).outcome.manifests[0].cargo, [recipe.output]);
});

test('only current leader moves the whole party and a foreign party cannot read or act', () => {
  const world = create();
  for (const action of [{ type: 'enter' }, { type: 'travel', cellId: '2:1' }, { type: 'close' }] as WorldAction[])
    assert.throws(() => command(world, action, member), /лидер/);
  assert.throws(() => command(world, { type: 'enter' }, { ...actor, partyId: 'foreign' }), /доступа/);
  assert.throws(() => worldView(world, { ...actor, partyId: 'foreign' }), /доступа/);
  assert.throws(() => command(world, { type: 'travel', cellId: '0:0' }), /соседнюю/);
  const traveled = command(world, { type: 'travel', cellId: '2:1' }).state;
  const inside = command(traveled, { type: 'enter' }).state;
  assert.deepEqual(worldView(inside, actor).location, worldView(inside, member).location);
  assert.throws(() => command(inside, { type: 'travel', cellId: '2:2' }), /макрокарту/);
  // Leadership comes from the application, so transfer does not generate another world.
  const moved = command(inside, { type: 'move', frames: [{ sequence: 1, x: .5, z: .5, jump: false }] }, { ...member, isLeader: true }).state;
  assert.equal(moved.id, world.id); assert.equal(moved.regions.length, 1);
});

test('movement accepts only sequenced input frames and reserves party control for the leader', () => {
  const world = enter(), before = structuredClone(world);
  assert.equal(worldCommandSchema.safeParse({ operationId, expectedRevision: world.revision, action: { type: 'move', position: { x: 99, y: 3, z: 9 } } }).success, false);
  const frames = [{ sequence: 1, x: 1, z: 1, jump: true }];
  assert.throws(() => command(world, { type: 'move', frames }, member), /лидер/);
  const moved = command(world, { type: 'move', frames }).state;
  assert.ok(moved.location!.position!.x > world.location!.position!.x && moved.location!.position!.z > world.location!.position!.z);
  assert.ok(moved.location!.position!.y > world.location!.position!.y);
  assert.deepEqual(world, before);
});

test('two distinct axes harvest two distinct trees by class, and only the acting member receives cargo', () => {
  const axes: ItemDefinition[] = [seedContent.items.find(item => item.id === 'woodcutting-axe')!,
    { id: 'another-axe', name: 'Другой топор', description: '', groupId: 'tools', stackLimit: 1, toolClassId: 'axe' }];
  for (const item of axes) for (const [blockId, material] of [['oak-trunk', 'oak-wood'], ['pine-trunk', 'pine-wood']]) {
    const world = enter(), p = { ...worldVoxel(world.location!.position!), x: Math.floor(world.location!.position!.x) + 2 };
    writeWorldBlock(currentRegion(world), p, blockId);
    const instanceId = item.id === 'woodcutting-axe' ? toolId : '00000000-0000-4000-8000-000000000003';
    const inventory: InventoryState = { ownerId: member.characterId,
      inventories: [{ id: 'bag', ownerId: member.characterId, name: 'Рюкзак', primary: true, capacity: 50 }],
      items: [{ id: instanceId, ownerId: member.characterId, inventoryId: 'bag', itemId: item.id, quantity: 1, equippedSlot: null }],
    };
    const result = harvest(world, p, resolveWorldTool(inventory, instanceId, axes, 100), member);
    assert.ok(result.outcome.loot.some(loot => loot.itemId === material && loot.quantity === 2));
    assert.equal(worldView(result.state, actor).cargo.length, 0);
    assert.deepEqual(worldView(result.state, member).cargo, result.outcome.loot);
    assert.equal(worldBlockAt(currentRegion(result.state), p), null);
    assert.equal(worldBlockAt(currentRegion(world), p), blockId);
  }
});

test('starter axes clear trees and pickaxes excavate terrain without crossing tool classes', () => {
  for (const [tool, blockIds, wrongTool] of [
    [pickaxe, ['soil', 'grass', 'stone', 'copper-vein'], axe],
    [axe, ['oak-trunk', 'pine-trunk', 'leaves'], pickaxe],
  ] as const) for (const blockId of blockIds) {
    const world = enter(), position = floor(world);
    writeWorldBlock(currentRegion(world), position, blockId);
    assert.throws(() => harvest(world, position, wrongTool), /инструмент/);
    const result = harvest(world, position, tool);
    assert.equal(result.outcome.success, true);
    assert.equal(worldBlockAt(currentRegion(result.state), position), null);
    assert.equal(result.outcome.xpGained, 1);
  }
});

test('tool ownership, instance, class, distance, resource level and minigame are server inputs', () => {
  const world = enter(); const position = floor(world); const before = structuredClone(world);
  for (const tool of [axe, { ...shovel, ownerCharacterId: 'stranger' }, { ...shovel, instanceId: operationId }, undefined]) {
    assert.throws(() => applyWorldCommand(world, { operationId, expectedRevision: world.revision,
      action: { type: 'harvest', position, toolInstanceId: toolId } }, actor, tool, () => assert.fail('Blocked attempt ran minigame')), /инструмент/);
  }
  assert.throws(() => harvest(world, { ...position, x: position.x + 3 }, shovel), /недостижим/);
  const grass = world.catalog.blocks.find(block => block.id === 'grass')!;
  grass.harvest!.level = 2;
  assert.throws(() => harvest(world, position, shovel), /уровень собирателя 2/);
  grass.harvest!.level = 1;
  assert.deepEqual(world, before);
  const result = applyWorldCommand(world, { operationId, expectedRevision: world.revision,
    action: { type: 'harvest', position, toolInstanceId: toolId } }, actor, shovel, context => {
    assert.deepEqual(context, { resourceId: 'forest-turf', resourceType: 'mineral', resourceLevel: 1, methodId: 'shovel' }); return true;
  });
  assert.equal(result.outcome.xpGained, 1);
  assert.equal(worldCommandSchema.safeParse({ operationId, expectedRevision: 0, action: { type: 'harvest', position, toolInstanceId: toolId, success: true, toolClassId: 'shovel' } }).success, false);
});

test('independent drops can total above 100%, merge the same material and preserve server rolls', () => {
  const world = enter();
  world.catalog.blocks.find(block => block.id === 'grass')!.harvest!.drops = [
    { itemId: 'peat', quantity: 1, chanceBps: 10000 }, { itemId: 'peat', quantity: 2, chanceBps: 10000 },
    { itemId: 'tree-resin', quantity: 2, chanceBps: 0 },
  ];
  const result = harvest(world, floor(world), shovel);
  assert.deepEqual(result.outcome.loot, [{ itemId: 'peat', quantity: 3 }]);
  assert.equal(result.outcome.rolls.length, 3);
  assert.ok(result.outcome.rolls.every(roll => Number.isInteger(roll) && roll >= 0 && roll < 10000));
  assert.deepEqual(harvest(world, floor(world), shovel), result);
});

test('probabilistic bonuses sometimes drop and sometimes do not while the base yield stays guaranteed', () => {
  const base = enter(); let withBonus = 0;
  for (let sample = 0; sample < 40; sample++) {
    const world = structuredClone(base); world.rngState = sample * 10000000;
    const result = harvest(world, floor(world), shovel);
    assert.ok(result.outcome.loot.some(entry => entry.itemId === 'peat' && entry.quantity === 1));
    if (result.outcome.loot.some(entry => entry.itemId === 'healing-herb')) withBonus++;
  }
  assert.ok(withBonus > 0 && withBonus < 40);
});

test('persistent gathering XP is supplied explicitly and an unloaded participant cannot lose progress', () => {
  const unloaded = create(); unloaded.gatherers = [];
  const inside = command(unloaded, { type: 'enter' }).state;
  assert.throws(() => harvest(inside, floor(inside), shovel), /Прогресс собирателя не загружен/);
  const world = enter(); world.gatherers[0].xp = 10;
  world.catalog.blocks.find(block => block.id === 'grass')!.harvest!.level = 2;
  const result = harvest(world, floor(world), shovel);
  assert.equal(result.state.gatherers[0].xp, 12); assert.equal(result.outcome.xpGained, 2);
  const closed = command(result.state, { type: 'close' }).state;
  assert.equal(closed.gatherers[0].xp, 12);
});

test('empty independent drop result still exhausts the block once and awards gathering experience', () => {
  const world = enter();
  world.catalog.blocks.find(block => block.id === 'grass')!.harvest!.drops = [{ itemId: 'peat', quantity: 1, chanceBps: 0 }];
  const result = harvest(world, floor(world), shovel);
  assert.deepEqual(result.outcome.loot, []); assert.equal(result.outcome.xpGained, 1);
  assert.equal(worldBlockAt(currentRegion(result.state), floor(world)), null);
});

test('full cargo reserves possible bonuses before minigame and leaves the input completely intact', () => {
  const world = enter(); world.gatherers[0].cargo = [{ itemId: 'peat', quantity: 23 }];
  const before = structuredClone(world);
  assert.throws(() => applyWorldCommand(world, { operationId, expectedRevision: world.revision, action: { type: 'harvest', position: floor(world), toolInstanceId: toolId } },
    actor, shovel, () => assert.fail('Full cargo ran minigame')), /места в грузе/);
  assert.deepEqual(world, before);
});

test('failed minigame changes neither block, cargo, XP nor saved random stream', () => {
  const world = enter(); const result = applyWorldCommand(world,
    { operationId, expectedRevision: world.revision, action: { type: 'harvest', position: floor(world), toolInstanceId: toolId } }, actor, shovel, () => false);
  assert.equal(result.outcome.success, false); assert.deepEqual(result.outcome.rolls, []);
  assert.equal(result.state.rngState, world.rngState); assert.equal(result.state.gatherers[0].xp, 0);
  assert.deepEqual(result.state.regions, world.regions); assert.deepEqual(result.state.gatherers[0].cargo, []);
});

test('excavation preserves a supported fractional position and revisiting loads the altered snapshot without regeneration', () => {
  const world = enter(), position = floor(world);
  const dug = harvest(world, position, shovel).state;
  assert.equal(dug.location!.position!.y, world.location!.position!.y);
  const left = command(dug, { type: 'leave' }).state;
  const away = command(left, { type: 'travel', cellId: '2:1' }).state;
  const neighbor = command(away, { type: 'enter' }).state;
  const back = command(command(command(neighbor, { type: 'leave' }).state, { type: 'travel', cellId: '2:2' }).state, { type: 'enter' }).state;
  assert.deepEqual(currentRegion(back), currentRegion(dug)); assert.equal(back.regions.length, 2);
  assert.equal(back.location!.position!.y, world.location!.position!.y); assert.deepEqual(back.gatherers, dug.gatherers);
});

test('stale revisions cannot harvest a shared block again and a spent block rejects a new operation', () => {
  const world = enter(), position = { ...worldVoxel(world.location!.position!), x: Math.floor(world.location!.position!.x) + 2 };
  writeWorldBlock(currentRegion(world), position, 'oak-trunk');
  const dug = harvest(world, position, axe).state;
  assert.throws(() => applyWorldCommand(dug, { operationId, expectedRevision: world.revision,
    action: { type: 'harvest', position, toolInstanceId: toolId } }, member, { ...axe, ownerCharacterId: member.characterId }), /Конфликт ревизии/);
  assert.throws(() => harvest(dug, position, axe), /нельзя добыть/);
  assert.equal(dug.gatherers.filter(entry => entry.cargo.length).length, 1); assert.equal(dug.gatherers[0].xp, 1);
});

test('JSON snapshot round trip preserves generation, loot RNG, cargo and further command results', () => {
  const world = harvest(enter(), floor(enter()), shovel).state;
  const restored = JSON.parse(JSON.stringify(world)) as VoxelWorld;
  const next = { ...floor(world), x: floor(world).x + 2 };
  assert.deepEqual(harvest(restored, next, shovel), harvest(world, next, shovel));
  assert.deepEqual(worldView(restored, actor), worldView(world, actor));
});

test('view hides buried ore, sealed cavities, seeds, drop tables and internal chunk palettes', () => {
  let world = enter(); const p = worldVoxel(world.location!.position!);
  const hidden = { ...p, y: 1 };
  writeWorldBlock(currentRegion(world), hidden, 'copper-vein');
  writeWorldBlock(currentRegion(world), { x: 1, y: 1, z: 1 }, null);
  writeWorldBlock(currentRegion(world), { x: 2, y: 1, z: 1 }, 'copper-vein');
  const view = worldView(world, actor);
  assert.equal(view.region!.blocks.some(block => block.blockId === 'copper-vein'), false);
  const serialized = JSON.stringify(view);
  for (const key of ['seed', 'rngState', 'drops', 'chanceBps', 'chunks', 'catalog']) assert.equal(serialized.includes(`"${key}"`), false);
  for (let y = Math.floor(world.location!.position!.y) - 1; y > 1; y--) writeWorldBlock(currentRegion(world), { ...worldVoxel(world.location!.position!), y }, null);
  assert.ok(worldView(world, actor).region!.blocks.some(block => block.blockId === 'copper-vein' && block.position.x === hidden.x && block.position.z === hidden.z));
  assert.equal(worldView(world, actor).region!.blocks.some(block => block.position.x === 2 && block.position.y === 1 && block.position.z === 1), false);
});

test('closing deletes geometry, seals each owner cargo and retains experience without granting inventory', () => {
  let world = harvest(enter(), floor(enter()), shovel).state;
  world = harvest(world, { ...floor(world), x: floor(world).x + 2 }, { ...shovel, ownerCharacterId: member.characterId }, member).state;
  const before = structuredClone(world);
  const result = command(world, { type: 'close' });
  assert.equal(result.outcome.manifests.length, 2); assert.equal(new Set(result.outcome.manifests.map(entry => entry.id)).size, 2);
  for (const manifest of result.outcome.manifests) {
    const gatherer = before.gatherers.find(entry => entry.characterId === manifest.characterId)!;
    assert.deepEqual(manifest.cargo, gatherer.cargo); assert.equal(manifest.playerId, gatherer.playerId);
  }
  assert.equal(result.state.status, 'closed'); assert.equal(result.state.location, null);
  assert.deepEqual(result.state.map, []); assert.deepEqual(result.state.regions, []);
  assert.ok(result.state.gatherers.every(entry => entry.cargo.length === 0 && entry.xp === 1));
  assert.throws(() => command(result.state, { type: 'enter' }), /закрыта/);
  assert.throws(() => command(result.state, { type: 'close' }), /закрыта/);
  assert.deepEqual(world, before);
});

test('building requires exact reserved materials, safe reachable air, and preserves the input on failure', () => {
  const world = enter(), p = worldVoxel(world.location!.position!), target = { ...p, x: p.x + 2 };
  const region = currentRegion(world); writeWorldBlock(region, target, null);
  const permit = { ownerCharacterId: actor.characterId, recipeId: 'stone-masonry', materials: [
    { instanceId: 'stone', reservationId: 'r1', itemId: 'flint', quantity: 4 },
    { instanceId: 'resin', reservationId: 'r2', itemId: 'tree-resin', quantity: 1 },
  ] };
  const build = (position = target, proof: typeof permit | undefined = permit, who = actor) => applyWorldCommand(world,
    { operationId, expectedRevision: world.revision, action: { type: 'build', position, recipeId: permit.recipeId } }, who, undefined, undefined, proof);
  const before = structuredClone(world);
  assert.throws(() => applyWorldCommand(world, { operationId, expectedRevision: world.revision, action: { type: 'build', position: target, recipeId: permit.recipeId } }, actor), /зарезервированы/);
  assert.throws(() => build(target, { ...permit, ownerCharacterId: 'stranger' }), /зарезервированы/);
  assert.throws(() => build(target, { ...permit, materials: permit.materials.slice(0, 1) }), /рецепту/);
  assert.throws(() => build(target, { ...permit, materials: [...permit.materials, permit.materials[0]] }), /рецепту/);
  assert.throws(() => build({ ...target, x: target.x + 3 }), /недостижимо/);
  assert.throws(() => build(p), /недостижимо|занято|входа/);
  assert.throws(() => build(floor(world)), /занято/);
  assert.deepEqual(world, before);
  const result = build();
  assert.equal(worldBlockAt(currentRegion(result.state), target), 'masonry');
  assert.equal(result.state.revision, world.revision + 1);
  assert.deepEqual(result.state.gatherers, world.gatherers);
  assert.equal(result.outcome.type, 'build');
  assert.equal(worldView(result.state, actor).region!.palette.find(block => block.id === 'masonry')?.name, 'Каменная кладка');
  const follower = build(target, { ...permit, ownerCharacterId: member.characterId }, member);
  assert.equal(worldBlockAt(currentRegion(follower.state), target), 'masonry');
});


test('collect seals only the acting member cargo without closing or changing the region', () => {
  const world = enter(); world.gatherers[0].cargo = [{ itemId: 'oak-wood', quantity: 2 }]; world.gatherers[1].cargo = [{ itemId: 'flint', quantity: 3 }];
  const before = structuredClone(world), result = command(world, { type: 'collect' }, member);
  assert.deepEqual(world, before); assert.equal(result.state.status, 'active');
  assert.deepEqual(result.state.regions, world.regions); assert.deepEqual(result.state.location, world.location);
  assert.deepEqual(result.state.gatherers[0].cargo, world.gatherers[0].cargo); assert.deepEqual(result.state.gatherers[1].cargo, []);
  assert.deepEqual(result.outcome.manifests[0].cargo, [{ itemId: 'flint', quantity: 3 }]);
  assert.equal(result.outcome.manifests[0].characterId, member.characterId);
  assert.deepEqual(command(result.state, { type: 'collect' }, member).outcome.manifests, []);
});

test('block HP is shared and persisted, strength changes hit count, and incompatible or fast hits are harmless', () => {
  for (const [power, hits] of [[10, 10], [25, 4]]) {
    let world = enter(); const p = { ...worldVoxel(world.location!.position!), x: Math.floor(world.location!.position!.x) + 2 };
    writeWorldBlock(currentRegion(world), p, 'oak-trunk');
    const initialXp = world.gatherers[0].xp, rng = world.rngState;
    for (let n = 1; n <= hits; n++) {
      const usedAt = n * 300, tool = { ...axe, power, usedAt }, request = { operationId, expectedRevision: world.revision, action: { type: 'harvest' as const, position: p, toolInstanceId: toolId } };
      const before = structuredClone(world);
      assert.throws(() => applyWorldCommand(world, request, actor, { ...tool, toolClassId: 'pickaxe' }), /класса/);
      assert.deepEqual(world, before);
      const result = applyWorldCommand(world, request, actor, tool); world = JSON.parse(JSON.stringify(result.state));
      assert.equal(result.outcome.hit?.hp, Math.max(0, 100 - power * n));
      if (n < hits) {
        assert.deepEqual(result.outcome.loot, []); assert.equal(result.outcome.xpGained, 0);
        assert.equal(world.rngState, rng); assert.equal(world.gatherers[0].xp, initialXp);
        assert.equal(worldBlockAt(currentRegion(world), p), 'oak-trunk');
        assert.equal(worldView(world, actor).region!.blocks.find(block => block.position.x === p.x && block.position.y === p.y && block.position.z === p.z)?.hp, 100 - power * n);
        const fast = { ...request, expectedRevision: world.revision };
        assert.throws(() => applyWorldCommand(world, fast, actor, { ...tool, usedAt: usedAt + 249 }), /частые/);
      } else {
        assert.equal(worldBlockAt(currentRegion(world), p), null); assert.equal(world.gatherers[0].xp, initialXp + 1);
        assert.equal(result.outcome.hit?.destroyed, true); assert.ok(result.outcome.loot.some(item => item.itemId === 'oak-wood'));
      }
    }
    writeWorldBlock(currentRegion(world), p, 'oak-trunk');
    assert.equal(worldView(world, actor).region!.blocks.find(block => block.position.x === p.x && block.position.y === p.y && block.position.z === p.z)?.hp, 100);
  }
});

test('idle ticks let a wolf reach a stationary hero around a wall', () => {
  let world = enter();
  const region = currentRegion(world);
  const position = { x: 6.5, y: 6, z: 8.5 };
  world.location!.position = position;
  for (let x = 3; x <= 13; x++) for (let z = 4; z <= 12; z++) {
    for (let y = 5; y <= 9; y++) writeWorldBlock(region, { x, y, z }, y === 5 ? 'grass' : null);
  }
  // The straight path is closed, including at the hero's eye height.
  for (let z = 7; z <= 9; z++) for (let y = 6; y <= 9; y++) writeWorldBlock(region, { x: 8, y, z }, 'stone');
  const wolf = { kind: 'wolf' as const, chasing: false, contact: false, position: { x: 10.5, y: 6, z: 8.5 } };
  const boar = { kind: 'boar' as const, chasing: false, contact: false, position: { x: 12.5, y: 6, z: 8.5 } };
  world.location!.monsters = [wolf, boar];
  advanceMonsters(region, [wolf], position, .5);
  assert.equal(wolf.chasing, false, 'a wall blocks detection');
  wolf.chasing = true; // Already spotted before the hero moved behind the wall.
  const tick = (usedAt: number, who = actor) => applyWorldCommand(world, {
    operationId, expectedRevision: world.revision, action: { type: 'idle' },
  }, who, undefined, undefined, undefined, { usedAt }).state;
  assert.throws(() => tick(1000, member), /лидер/);
  const motion = structuredClone(world.location!.motion);
  world = tick(1000);
  assert.deepEqual(tick(1001), world, 'fast requests do not advance time or the revision');
  for (let now = 1350; now <= 5200 && !world.location!.monsters![0].contact; now += 350) {
    world = tick(now);
    const cell = worldVoxel(world.location!.monsters![0].position);
    assert.equal(worldBlockAt(region, cell), null);
  }
  assert.ok(world.location!.monsters![0].contact, 'the wolf walks around the wall');
  assert.equal(world.location!.monsters![1].chasing, false);
  assert.notDeepEqual(world.location!.monsters![1].position, boar.position, 'a neutral creature patrols');
  assert.deepEqual(world.location!.position, position);
  assert.deepEqual(world.location!.motion, motion);
  assert.equal('monsterClock' in worldView(world, actor).location!, false);
  const left = command(world, { type: 'leave' }).state;
  assert.deepEqual(currentRegion(left).monsters, world.location!.monsters);
});

test('new forest regions place each creature in its habitat and retain existing populations', () => {
  for (const seed of [0, 7, 48, 1234]) {
    const start = createVoxelWorld({ id: 'forest', partyId: actor.partyId, seed, catalog: initialWorldCatalog,
      settings: defaultWorldSettings, items: seedContent.items, gatherers: gatherers() });
    const world = command(start, { type: 'enter' }).state;
    const region = currentRegion(world);
    const monsters = world.location!.monsters!;
    assert.equal(monsters.length, 4);
    assert.deepEqual(monsters, command(start, { type: 'enter' }).state.location!.monsters);
    const { blockSizeMeters: scale } = world.settings;
    const { size } = region;
    const trunkColumns: VoxelPosition[] = [];
    for (let x = 0; x < size.x; x++) for (let z = 0; z < size.z; z++) {
      for (let y = 0; y < size.y; y++) {
        if (!['oak-trunk', 'pine-trunk'].includes(worldBlockAt(region, { x, y, z }) ?? '')) continue;
        trunkColumns.push({ x: x + .5, y, z: z + .5 });
        break;
      }
    }
    for (const { kind, position } of monsters) {
      const feet = worldVoxel(position);
      const surface = worldBlockAt(region, { ...feet, y: feet.y - 1 });
      assert.ok(canStandInWorld(region, feet));
      if (kind === 'golem') {
        assert.ok(surface === 'granite' || surface === 'snow');
        assert.deepEqual(region.golemGuardPost, position);
        const deposit = Array.from({ length: 7 ** 3 }, (_, i) => ({
          x: feet.x + i % 7 - 3,
          y: feet.y + Math.floor(i / 49) - 3,
          z: feet.z + Math.floor(i / 7) % 7 - 3,
        })).some(voxel => {
          if (!insideRegion(region, voxel)
            || Math.hypot(voxel.x + .5 - position.x, voxel.y + .5 - position.y, voxel.z + .5 - position.z) * scale > 1.5) return false;
          const block = worldBlockAt(region, voxel);
          return (block === 'granite' || block === 'copper-vein')
            && voxelNeighbors(voxel).some(face => insideRegion(region, face) && worldBlockAt(region, face) === null);
        });
        assert.ok(deposit, 'the golem has a deposit exposed to air next to its post');
      } else {
        const gaps = trunkColumns.map(tree => Math.hypot(tree.x - position.x, tree.z - position.z) * scale);
        const count = gaps.filter(gap => gap <= 3).length;
        assert.equal(surface, 'grass');
        if (kind === 'wolf') assert.ok(count <= 2 && gaps.every(gap => gap > 1.5));
        if (kind === 'boar') assert.ok(count >= 2);
        if (kind === 'ent') assert.ok(count >= 4);
      }
    }

    const left = command(world, { type: 'leave' }).state;
    // Snapshots created before guard posts were introduced keep their occupants.
    delete currentRegion(left).golemGuardPost;
    const reopened = command(left, { type: 'enter' }).state;
    assert.deepEqual(reopened.location!.monsters!.map(mob => mob.position), monsters.map(mob => mob.position));
    assert.equal(currentRegion(reopened).golemGuardPost, undefined);
  }
  assert.ok(enter().location!.monsters!.every(mob => mob.kind === 'wolf'), 'flat treeless worlds have no fabricated habitats');
});

test('the mountain golem abandons pursuit at the edge and returns to its post', () => {
  const region = currentRegion(enter());
  const post = { x: 6.5, y: 6, z: 8.5 };
  region.golemGuardPost = post;
  for (let x = 3; x <= 14; x++) for (let z = 4; z <= 12; z++) {
    for (let y = 5; y <= 9; y++) writeWorldBlock(region, { x, y, z }, y === 5 ? 'granite' : null);
  }
  const golem: WorldMonster = { kind: 'golem', position: { ...post }, contact: false, chasing: false };
  for (let step = 1; step <= 3; step++) {
    advanceMonsters(region, [golem], { ...post, x: post.x + 3 + step }, .5, step);
    assert.ok(golem.chasing);
    assert.equal(golem.position.x, post.x + step);
  }
  for (let step = 4; step <= 6; step++) {
    advanceMonsters(region, [golem], { ...post, x: post.x + 6.1 }, .5, step);
    assert.equal(golem.chasing, false);
    assert.equal(golem.contact, false);
    assert.equal(golem.position.x, post.x + 6 - step);
  }
  advanceMonsters(region, [golem], { ...post, x: post.x + 7 }, .5, 8);
  assert.deepEqual(golem.position, post);
});

test('campfire recipes require an accessible station but only reserve their ingredients', () => {
  let world = enter();
  const region = currentRegion(world);
  const position = { ...worldVoxel(world.location!.position!), x: Math.floor(world.location!.position!.x) + 2 };
  for (let x = position.x - 1; x <= position.x; x++) for (let y = position.y; y <= position.y + 3; y++)
    writeWorldBlock(region, { x, y, z: position.z }, null);
  writeWorldBlock(region, { ...position, y: position.y - 1 }, 'soil');
  // The campfire can be built with a saved catalogue that predates the block.
  world.catalog.blocks = world.catalog.blocks.filter(block => block.id !== 'campfire');
  const action = (input: WorldAction, who = actor) => {
    const recipe = 'recipeId' in input ? findWorldRecipe(input.recipeId) : undefined;
    const permit = recipe && 'recipeId' in input ? { ownerCharacterId: who.characterId, recipeId: input.recipeId,
      materials: recipe.ingredients.map((cost, index) => ({ ...cost, instanceId: `item-${index}`, reservationId: `reservation-${index}` })) } : undefined;
    return applyWorldCommand(world, { operationId, expectedRevision: world.revision, action: input }, who, undefined, undefined, permit);
  };
  assert.throws(() => action({ type: 'camp', position, recipeId: 'roast-meat' }, member), /костру/);
  world = action({ type: 'build', position, recipeId: 'build-campfire' }).state;
  assert.equal(worldBlockAt(currentRegion(world), position), 'campfire');
  const cooked = action({ type: 'camp', position, recipeId: 'roast-meat' }, member);
  assert.deepEqual(cooked.outcome.loot, [{ itemId: 'roasted-meat', quantity: 1 }]);
  world = cooked.state;
  const fired = action({ type: 'camp', position, recipeId: 'fire-clay-flasks' }, member);
  assert.deepEqual(fired.outcome.loot, [{ itemId: 'clay-flask', quantity: 2 }]);
  world = fired.state;
  assert.equal(worldBlockAt(currentRegion(world), position), 'campfire');
  assert.equal('conditions' in worldView(world, member).location!, false);
});

test('supplies and rest affect only their owner and persist across leaving the site', () => {
  let world = enter();
  world.location!.conditions = { [member.characterId]: { satiety: 20, hydration: 20, stamina: 30, mealHits: 0 } };
  const position = { ...worldVoxel(world.location!.position!), x: Math.floor(world.location!.position!.x) + 2 };
  const region = currentRegion(world);
  for (let x = position.x - 1; x <= position.x; x++) for (let y = position.y; y <= position.y + 3; y++)
    writeWorldBlock(region, { x, y, z: position.z }, null);
  writeWorldBlock(region, position, 'campfire');
  function useSupply(recipeId: string) {
    const ingredients = findWorldRecipe(recipeId)!.ingredients;
    const permit = { ownerCharacterId: member.characterId, recipeId, materials: ingredients.map(ingredient => ({
      ...ingredient, instanceId: 'supply', reservationId: 'hold',
    })) };
    return applyWorldCommand(world, { operationId, expectedRevision: world.revision, action: { type: 'supply', recipeId } }, member, undefined, undefined, permit);
  }
  world = useSupply('eat-roast').state;
  assert.deepEqual(worldView(world, member).condition, { satiety: 65, hydration: 20, stamina: 50, mealHits: 8 });
  const drink = useSupply('drink-water');
  assert.deepEqual(drink.outcome.loot, [{ itemId: 'clay-flask', quantity: 1 }]);
  world = drink.state;
  world = command(world, { type: 'rest', position }, member).state;
  assert.deepEqual(worldView(world, member).condition, { satiety: 65, hydration: 80, stamina: 100, mealHits: 8 });
  assert.equal(worldView(world, actor).condition?.hydration, 100);
  assert.deepEqual(command(world, { type: 'leave' }).state.location!.conditions, world.location!.conditions);
});

test('the world clock starts at eight and tracks the same solar cycle after snapshot reload', () => {
  const startedAt = 150_000;
  const newWorld = createVoxelWorld({ id: 'sun', partyId: actor.partyId, seed: 2, dayStartedAt: startedAt,
    catalog: initialWorldCatalog, settings: settings(), items: seedContent.items, gatherers: gatherers() });
  const inside = command(newWorld, { type: 'enter' }).state;
  const saved = worldView(JSON.parse(JSON.stringify(inside)) as VoxelWorld, actor);
  assert.equal(saved.dayStartedAt, startedAt);
  const at = (hours: number) => worldDaylight(saved.dayStartedAt!, startedAt + hours * worldDayDurationMs / 24);
  assert.equal(at(0).minute, 480);
  assert.equal(at(4).elevation, 1);
  assert.equal(at(10).phase, 'dusk');
  assert.equal(at(14).phase, 'night');
  assert.equal(at(16).minute, 0);
  assert.equal(at(16).day, 2);
  assert.equal(at(22).phase, 'dawn');
  assert.deepEqual(at(24), { ...at(0), day: 2 });
});

test('a torch uses the building reserve and lights can be placed in existing snapshots', () => {
  const state = enter();
  const region = currentRegion(state);
  const feet = worldVoxel(state.location!.position!);
  const position = { ...feet, x: feet.x + 2 };
  for (let x = feet.x + 1; x <= position.x; x++) for (let y = feet.y; y <= feet.y + 3; y++)
    writeWorldBlock(region, { x, y, z: feet.z }, null);
  writeWorldBlock(region, { ...position, y: position.y - 1 }, 'stone');
  state.catalog.blocks = state.catalog.blocks.filter(block => block.id !== 'torch');
  const recipe = findWorldRecipe('build-torch')!;
  const request = { operationId, expectedRevision: state.revision, action: { type: 'build' as const, position, recipeId: recipe.id } };
  const permit = { ownerCharacterId: actor.characterId, recipeId: recipe.id,
    materials: recipe.ingredients.map((cost, index) => ({ ...cost, instanceId: `item-${index}`, reservationId: `reservation-${index}` })) };
  assert.throws(() => applyWorldCommand(state, request, actor), /не зарезервированы/);
  const next = applyWorldCommand(state, request, actor, undefined, undefined, permit).state;
  assert.equal(worldBlockAt(currentRegion(next), position), 'torch');
  assert.ok(worldView(next, actor).region?.palette.some(block => block.id === 'torch'));
});

test('trail stew and tea restore different reserves and the meal bonus never stacks', () => {
  const condition = { satiety: 12, hydration: 20, stamina: 15, mealHits: 0 };
  applySupply(condition, supplyRecipes.find(recipe => recipe.id === 'eat-trail-stew')!);
  assert.deepEqual(condition, { satiety: 77, hydration: 45, stamina: 45, mealHits: 12 });
  for (let hit = 0; hit < 12; hit++) effortForHit(condition);
  assert.equal(condition.stamina, 21);
  assert.equal(condition.mealHits, 0);
  applySupply(condition, supplyRecipes.find(recipe => recipe.id === 'drink-herbal-tea')!);
  assert.deepEqual(condition, { satiety: 53, hydration: 69, stamina: 51, mealHits: 0 });
  for (let meal = 0; meal < 2; meal++) applySupply(condition, supplyRecipes.find(recipe => recipe.id === 'eat-trail-stew')!);
  assert.equal(condition.mealHits, 12);
  assert.equal(condition.satiety, 100);
});
