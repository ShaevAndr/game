import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hitHomeBaseStructure, homeBaseTerrainReader, seasonalHomeBaseBlocks } from '@game/core';
import { subdivideSeasonalSave } from '../src/modules/home-base/application/subdivide-seasonal-save';

test('subdivision preserves missing terrain, buildings, and the original chest inventory', () => {
  const block = { x: 4, y: 1, z: 8 };
  const chest = { x: 4, y: 2, z: 8 };
  const dug = { x: 4, y: 0, z: 7 };
  const treasure = { x: 5, y: 1, z: 8 };
  const result = subdivideSeasonalSave({
    revision: 3, blockGroups: [],
    terrain: {
      season: 'summer', materials: seasonalHomeBaseBlocks,
      layers: [{ minY: -11, maxY: 0, kind: 'bedrock' }],
      cells: [{ position: dug, kind: 'opal' }, { position: treasure, kind: 'treasure' }],
    },
    terrainChanges: [{ position: dug, hp: 0 }, { position: treasure, hp: 0 }],
    objects: [
      { kind: 'masonry', position: block },
      { kind: 'chest', position: chest, inventoryId: 'original-inventory' },
    ],
  });
  assert.equal(result.terrain.subdivision, 2);
  assert.equal(result.revision, 4);
  const buildings = result.objects.filter(object => object.kind !== 'chest' && object.kind !== 'herb');
  assert.equal(buildings.length, 8);
  assert.equal(buildings.filter(object => !object.salvageDisabled).length, 1);
  const tool = { toolClassId: 'pickaxe', power: 100, instanceId: 'pickaxe', ownerCharacterId: 'hero', usedAt: 0 };
  assert.deepEqual(buildings.flatMap(object => hitHomeBaseStructure(object, tool, result.terrain).loot),
    [{ itemId: 'flint', quantity: 1 }]);
  assert.deepEqual(result.objects.find(object => object.kind === 'chest'), {
    kind: 'chest', position: { x: 8, y: 4, z: 16 }, inventoryId: 'original-inventory',
  });
  assert.equal(result.terrain.cells.filter(cell => cell.kind === 'treasure').length, 1);
  assert.equal(result.terrainChanges?.length, 9);
  const at = homeBaseTerrainReader(result.terrain, result.terrainChanges);
  for (const change of result.terrainChanges ?? []) assert.equal(at(change.position), undefined);
});
