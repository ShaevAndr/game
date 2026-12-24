import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkHomeBaseAction, generateHomeBaseTerrain, generateSeasonalHomeBaseTerrain, hitHomeBaseStructure, hitHomeBaseTerrain,
  homeBaseCommandSchema, homeBaseDropLanding, homeBasePlot, homeBaseRegion, homeBaseSceneBuilds, homeBaseSeasonalPlot,
  homeBaseTerrainReader, homeBaseTreasure, homeBaseView, seasonalHomeBaseBlocks,
  type HomeBaseAction, type HomeBaseState,
} from './index';

const characterId = 'hero';
const player = { ...homeBaseSeasonalPlot.spawn, z: homeBaseSeasonalPlot.spawn.z + 2.5 };
const instanceId = 'fc2751f1-e73f-4490-bdda-4842b33b71bd';
const actionEnvelope = { operationId: 'b6dd79c7-e0fe-4062-b5bf-17846d931a83', expectedRevision: 0 };
const empty: HomeBaseState = { revision: 0, objects: [] };
const tool = (toolClassId: string, power = 10) => ({ instanceId, ownerCharacterId: characterId, toolClassId, power, usedAt: 0 });

test('seasonal terrain preserves plot dimensions and cave clearance, and selects catalog variants', () => {
  const summer = generateSeasonalHomeBaseTerrain(characterId, 'summer');
  const winter = generateSeasonalHomeBaseTerrain(characterId, 'winter');
  assert.deepEqual(summer, generateSeasonalHomeBaseTerrain('HERO', 'summer', [...seasonalHomeBaseBlocks].reverse()));
  assert.notDeepEqual(summer.cells, generateSeasonalHomeBaseTerrain('another-hero', 'summer').cells);
  assert.deepEqual(summer.cells.map(cell => cell.position), winter.cells.map(cell => cell.position));
  assert.deepEqual(homeBaseSeasonalPlot.size, { x: 64, y: 36, z: 64 });
  assert.equal(homeBaseSeasonalPlot.minY, homeBasePlot.minY * 2);
  assert.equal(homeBaseSeasonalPlot.blockSizeMeters, .75);

  for (const terrain of [summer, winter]) {
    const at = homeBaseTerrainReader(terrain);
    for (let z = 12; z < 46; z++) for (let y = 2; y < 10; y++) {
      assert.equal(at({ x: 44, y, z }), undefined);
    }
    assert.ok(at({ x: 44, y: 1, z: 12 }));
    assert.ok(at({ x: 44, y: 12, z: 40 }));
    const chest = terrain.cells.find(cell => cell.kind === 'treasure' && cell.position.y > 0);
    const artifact = terrain.cells.find(cell => cell.kind === 'cave-artifact');
    assert.ok(chest && artifact);
    assert.deepEqual(at(chest.position)?.drops, homeBaseTreasure);
    assert.deepEqual(hitHomeBaseTerrain(at(artifact.position)!, tool('pickaxe', 25)).loot, [{ itemId: 'quartz', quantity: 2 }]);
  }
  const region = homeBaseRegion(empty, 0, summer);
  assert.deepEqual(region.size, { x: 64, y: 60, z: 64 });
  assert.deepEqual(region.spawn, { ...homeBaseSeasonalPlot.spawn, y: 26 });
  const summerPalette = region.palette;
  assert.ok(summerPalette.some(block => block.id === 'home-terrain-water' && block.passable && block.liquid));
  assert.ok(!summerPalette.some(block => block.id === 'water'));
  assert.deepEqual(homeBaseView(empty, 0, summer).features, []);
  assert.ok(homeBaseView(empty, 0).features.length);
});

test('seasonal placement validates the chosen face and uses the frozen recipe and tool rules', () => {
  const blocks = structuredClone(seasonalHomeBaseBlocks);
  const basalt = blocks.find(block => block.kind === 'basalt')!;
  basalt.build!.ingredients = [{ itemId: 'quartz', quantity: 2 }];
  basalt.maxHp = 81;
  const terrain = generateSeasonalHomeBaseTerrain(characterId, 'summer', blocks);
  basalt.maxHp = 100;
  assert.equal(homeBaseSceneBuilds().basalt, undefined);
  assert.equal(homeBaseSceneBuilds(terrain).basalt?.maxHp, 81);
  assert.deepEqual(homeBaseSceneBuilds(terrain).basalt?.ingredients, [{ itemId: 'quartz', quantity: 2 }]);
  assert.ok(homeBaseSceneBuilds(terrain).basalt?.groupIds?.includes('processed-stone'));

  const source = { x: 46, y: 1, z: 16 };
  const position = { ...source, y: 2 };
  const action = { type: 'place', kind: 'basalt', player, position } as const;
  const command = { ...actionEnvelope, season: 'summer', action };
  assert.equal(homeBaseCommandSchema.safeParse(command).success, false);
  assert.equal(homeBaseCommandSchema.safeParse({ ...command, action: { ...action, source } }).success, true);
  assert.equal(homeBaseCommandSchema.safeParse({ ...actionEnvelope, action: { ...action, kind: 'masonry' } }).success, true);
  assert.throws(() => checkHomeBaseAction(empty, action, 0, terrain), /грань/);
  assert.throws(() => checkHomeBaseAction(empty, { ...action, source: { ...source, x: 45 } }, 0, terrain), /грань/);
  assert.throws(() => checkHomeBaseAction(empty, { ...action, source, player: { x: 46.5, y: 2, z: 16.5 } }, 0, terrain), /Отойдите/);
  assert.equal(checkHomeBaseAction(empty, { ...action, source }, 0, terrain), undefined);
  const object = { kind: 'basalt', position } as const;
  assert.deepEqual(homeBaseView({ ...empty, objects: [object] }, 0, terrain).objects, [{ ...object, hp: 81 }]);
  assert.deepEqual(hitHomeBaseStructure(object, tool('pickaxe'), terrain), { hp: 71, loot: [] });
  assert.throws(() => hitHomeBaseStructure(object, tool('axe'), terrain), /подходящий инструмент/);
  assert.deepEqual(hitHomeBaseStructure({ ...object, kind: 'masonry' }, tool('axe')), { hp: 38, loot: [] });
});

test('water and plants are passable, ice is solid, and tools follow seasonal catalog permissions', () => {
  const summer = generateSeasonalHomeBaseTerrain(characterId, 'summer');
  const winter = generateSeasonalHomeBaseTerrain(characterId, 'winter');
  const at = homeBaseTerrainReader(summer);
  const water = { x: 20, y: -2, z: 16 };
  const feet = { x: 20.5, y: -2, z: 16.5 };
  const fill = { type: 'fill', instanceId, position: water, player: feet } as const;
  assert.equal(at(water)?.kind, 'water');
  assert.equal(checkHomeBaseAction(empty, fill, 0, summer), undefined);
  assert.throws(() => checkHomeBaseAction(empty, fill, 0, winter), /Подойдите/);
  assert.throws(() => checkHomeBaseAction(empty, { ...fill, position: { ...water, y: -1 }, player: { ...feet, y: 0 } }, 0, winter), /пресной воды/);
  const start = { ...water, y: 5 };
  assert.deepEqual(homeBaseDropLanding(empty, start, summer), water);
  assert.deepEqual(homeBaseDropLanding(empty, start, winter), { ...water, y: 0 });
  const reeds = at({ x: 16, y: 0, z: 16 })!;
  assert.equal(reeds.kind, 'reeds');
  assert.equal(reeds.passable, true);
  assert.deepEqual(hitHomeBaseTerrain(reeds, tool('blade')), { hp: 0, loot: [{ itemId: 'reed', quantity: 1 }] });
  assert.throws(() => hitHomeBaseTerrain(reeds, tool('pickaxe')), /подходящий инструмент/);
  assert.equal(hitHomeBaseTerrain(at({ x: 6, y: 1, z: 12 })!, tool('shovel')).hp, 0);
});

test('seasonal hits allow digging beneath terrain and placed objects while retaining cells above', () => {
  const terrain = generateSeasonalHomeBaseTerrain(characterId, 'summer');
  const trunk = { x: 8, y: 2, z: 12 };
  const action: HomeBaseAction = { type: 'hit', position: trunk, player: { x: 8.5, y: 2, z: 10.5 }, instanceId };
  assert.equal(checkHomeBaseAction(empty, action, 0, terrain), undefined);
  const at = homeBaseTerrainReader(terrain);
  assert.equal(hitHomeBaseTerrain(at(trunk)!, tool('axe', 30)).hp, 0);
  const updated = homeBaseTerrainReader(terrain, [{ position: trunk, hp: 0 }]);
  assert.equal(updated(trunk), undefined);
  assert.equal(updated({ ...trunk, y: 3 })?.kind, 'oak-trunk');

  const support = { kind: 'masonry', position: { x: 46, y: 3, z: 16 } } as const;
  const chest = { kind: 'chest', inventoryId: instanceId, position: { ...support.position, y: 4 } } as const;
  const state = { ...empty, objects: [support, chest] };
  const hit = { ...action, position: support.position, player };
  assert.equal(checkHomeBaseAction(state, hit, 0, terrain), support);
  const classicSupport = { x: 23, y: 2, z: 8 };
  const classic = { ...empty, objects: [
    { ...support, position: classicSupport },
    { ...chest, position: { ...classicSupport, y: 3 } },
  ] };
  assert.throws(() => checkHomeBaseAction(classic,
    { ...action, position: classicSupport, player: { x: 20.5, y: 1, z: 8.5 } }, 0, generateHomeBaseTerrain(characterId)), /опорой/);
});
