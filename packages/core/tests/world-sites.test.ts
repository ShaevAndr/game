import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  applyWorldCommand, closedTreasureBlock, createVoxelWorld, defaultWorldSettings, findWorldEntry, generateWorldMap,
  generateWorldRegion, initialWorldCatalog, integrateWorldMovement, createWorldMotion, openTreasureBlock, seedContent,
  worldBlockAt, worldBlockVisible, worldRegionSolid, worldSiteKinds, worldSites, worldView,
  type VoxelWorld, type WorldAction, type WorldActor, type WorldRegion,
} from '../src';

const settings = defaultWorldSettings;
const catalog = initialWorldCatalog;
const actor: WorldActor = { partyId: 'party', playerId: 'leader', characterId: 'leader-hero', membershipId: 'leader-member', isLeader: true };
const member: WorldActor = { ...actor, playerId: 'member', characterId: 'member-hero', membershipId: 'second-member', isLeader: false };
const command = (world: VoxelWorld, action: WorldAction, who = actor) =>
  applyWorldCommand(world, { operationId: randomUUID(), expectedRevision: world.revision, action }, who);

function walkToTreasure(region: WorldRegion, scale: number) {
  const site = region.site!;
  const solid = worldRegionSolid(region);
  let position = findWorldEntry(region, scale), motion = createWorldMotion(position, solid, scale);
  const x = Math.sign(site.chest.x - region.spawn.x), z = Math.sign(site.chest.z - region.spawn.z);
  for (let sequence = 1; sequence <= 120; sequence++) {
    if (worldBlockVisible(region, position, site.chest, scale)) return position;
    ({ position, motion } = integrateWorldMovement(position, motion, { sequence, x, z, jump: false }, solid, scale));
  }
  assert.fail(`${site.kind}: no walkable route from ${JSON.stringify(region.spawn)} to ${JSON.stringify(site.chest)}, stopped at ${JSON.stringify(position)}`);
}

test('seeded map has six reachable kinds of site and an ordinary starting cell', () => {
  for (const seed of [0, 1, 1234, 31415, 0xffffffff]) {
    const map = generateWorldMap(seed, catalog, settings);
    assert.equal(map.find(cell => cell.x === 2 && cell.z === 2)?.site, undefined);
    const cells = map.filter(cell => cell.site);
    assert.deepEqual(cells.map(cell => cell.site).sort(), [...worldSiteKinds].sort());
    assert.ok(cells.some(cell => Math.abs(cell.x - 2) + Math.abs(cell.z - 2) === 1));
    assert.deepEqual(map, generateWorldMap(seed, catalog, settings));
    for (const cell of cells) {
      const area = generateWorldRegion(seed, map, cell.id, catalog, settings);
      assert.equal(area.site!.kind, cell.site);
      assert.equal(worldBlockAt(area, area.site!.chest), closedTreasureBlock.id);
      const { blockSizeMeters: scale } = settings, solid = worldRegionSolid(area);
      let position = walkToTreasure(area, scale), motion = createWorldMotion(position, solid, scale);
      const x = Math.sign(area.spawn.x - area.site!.chest.x), z = Math.sign(area.spawn.z - area.site!.chest.z);
      for (let sequence = 1; sequence <= 120 && Math.hypot(position.x - area.spawn.x - .5, position.z - area.spawn.z - .5) > 1; sequence++) {
        ({ position, motion } = integrateWorldMovement(position, motion, { sequence, x, z, jump: false }, solid, scale));
      }
      assert.ok(Math.hypot(position.x - area.spawn.x - .5, position.z - area.spawn.z - .5) <= 1, `${cell.site} exit`);
    }
  }
});

test('opening a treasure requires proximity, grants one personal cargo and remains open after revisiting', () => {
  let world = createVoxelWorld({ id: 'world', partyId: actor.partyId, seed: 1234, catalog, settings, items: seedContent.items,
    gatherers: [actor, member].map(({ playerId, characterId }) => ({ playerId, characterId, xp: 0 })) });
  const neighbor = world.map.find(cell => cell.site && Math.abs(cell.x - 2) + Math.abs(cell.z - 2) === 1)!;
  world = command(world, { type: 'travel', cellId: neighbor.id }).state;
  world = command(world, { type: 'enter' }).state;
  const region = world.regions[0], site = region.site!;
  const action = { type: 'open-treasure', position: site.chest } as const;

  assert.ok(worldView(world, member).region?.site);
  assert.equal('chest' in worldView(world, member).region!.site!, false);
  assert.throws(() => command(world, action, member), /Подойдите/);
  world.location!.position = walkToTreasure(region, settings.blockSizeMeters);
  const full = structuredClone(world);
  full.gatherers[1].cargo = [{ itemId: 'flint', quantity: settings.cargoCapacity }];
  assert.throws(() => command(full, action, member), /Недостаточно места/);
  assert.equal(full.regions[0].site!.opened, false);

  const opened = command(world, action, member);
  assert.deepEqual(opened.outcome.loot, worldSites[site.kind].loot);
  assert.deepEqual(worldView(opened.state, actor).cargo, []);
  assert.deepEqual(worldView(opened.state, member).cargo, opened.outcome.loot);
  assert.equal(opened.state.regions[0].revision, region.revision + 1);
  assert.equal(worldBlockAt(opened.state.regions[0], site.chest), openTreasureBlock.id);
  assert.throws(() => command(opened.state, action), /уже открыл/);

  const left = command(JSON.parse(JSON.stringify(opened.state)) as VoxelWorld, { type: 'leave' }).state;
  const revisited = command(left, { type: 'enter' }).state;
  assert.equal(worldView(revisited, actor).map.find(cell => cell.id === neighbor.id)?.treasureOpened, true);
  assert.equal(worldBlockAt(revisited.regions[0], site.chest), openTreasureBlock.id);
  assert.ok(worldView(revisited, actor).region!.palette.some(block => block.model === 'open-chest'));
});
