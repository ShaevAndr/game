import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  generateHomeBaseTerrain, hitHomeBaseTerrain, homeBaseMinY, homeBasePlot, homeBaseRegion, homeBaseTerrainReader,
} from '../src';

const heroId = 'c0a21778-ee79-42f5-9d6d-93b0f9588b26';

test('a base composes bounded strata, a chamber, separate caches, and opal from its owner seed', () => {
  const terrain = generateHomeBaseTerrain(heroId);
  assert.deepEqual(terrain, generateHomeBaseTerrain(heroId.toUpperCase()));
  assert.notDeepEqual(terrain.cells, generateHomeBaseTerrain('5ec6ed24-f6dd-4f90-83d6-da1b9291f148').cells);

  const { size } = homeBasePlot;
  const keys = new Set(terrain.cells.map(({ position: { x, y, z } }) => `${x}:${y}:${z}`));
  assert.equal(keys.size, terrain.cells.length);
  for (const { position: { x, y, z } } of terrain.cells) {
    assert.ok(x > 0 && x < size.x - 1 && z > 0 && z < size.z - 1 && y > homeBaseMinY && y < -2);
  }
  const sample = homeBaseTerrainReader(terrain);
  for (let x = 0; x < size.x; x++) for (let z = 0; z < size.z; z++) {
    assert.equal(sample({ x, y: 0, z })?.kind, 'grass');
    assert.equal(sample({ x, y: homeBaseMinY, z })?.kind, 'bedrock');
  }
  const caches = terrain.cells.filter(({ kind }) => kind === 'treasure');
  const opal = terrain.cells.filter(({ kind }) => kind === 'opal');
  assert.equal(caches.length, 2);
  assert.ok(opal.length > 1);
  const ore = sample(opal[0].position);
  assert.ok(ore);
  const pick = { instanceId: 'pick', ownerCharacterId: heroId, toolClassId: 'pickaxe', power: 10, usedAt: 0 };
  assert.deepEqual(hitHomeBaseTerrain(ore, pick), { hp: 22, loot: [] });
  assert.deepEqual(hitHomeBaseTerrain({ ...ore, hp: 2 }, pick), { hp: 0, loot: [{ itemId: 'opal-ore', quantity: 1 }] });
  const room = caches.filter(({ position }) => !sample({ ...position, x: position.x - 2 }));
  assert.equal(room.length, 1);
  const { position: cache } = room[0];
  for (let level = cache.y; level < cache.y + 4; level++) {
    assert.equal(sample({ x: cache.x - 2, y: level, z: cache.z }), undefined);
  }
  assert.equal(sample({ ...cache, y: cache.y - 1 })?.kind, 'stone');
});

test('damage and excavation project to the same shifted coordinates used by the browser', () => {
  const terrain = generateHomeBaseTerrain(heroId);
  const top = { x: 18, y: 0, z: 14 };
  const soil = { ...top, y: -1 };
  const terrainChanges = [{ position: top, hp: 0 }, { position: soil, hp: 2 }];
  const state = { revision: 3, objects: [], terrainChanges };
  const sample = homeBaseTerrainReader(terrain, terrainChanges);
  assert.equal(sample(top), undefined);
  assert.equal(sample(soil)?.hp, 2);

  const region = homeBaseRegion(state, 0, terrain);
  assert.equal(region.spawn.y, homeBasePlot.spawn.y - homeBaseMinY);
  assert.equal(region.size.y, homeBasePlot.size.y - homeBaseMinY);
  const at = ({ x, y, z }: typeof top) => region.blocks.find(({ position }) =>
    position.x === x && position.y === y - homeBaseMinY && position.z === z);
  assert.equal(at(top), undefined);
  assert.equal(at(soil)?.blockId, 'home-terrain-soil');
  assert.equal(at({ ...top, y: homeBaseMinY })?.blockId, 'home-terrain-bedrock');
});
