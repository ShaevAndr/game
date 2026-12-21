import { worldBlockVisible, worldLineOfSight, worldMovementRules, worldVoxel } from './movement';
import { worldSeed } from './random';
import { insideRegion, voxelNeighbors, worldBlockAt, worldVoxelSolid } from './voxels';
import type { VoxelPosition, WorldBiome, WorldCatalog, WorldPosition, WorldRegion } from './types';

export const worldSpecies = {
  wolf: { name: 'Лесной волк', level: 2, hp: 140, sight: 6, loot: ['wolf-fur', 'wolf-fang'] },
  boar: { name: 'Кабан', level: 1, hp: 110, sight: 0, loot: ['meat', 'leather'] },
  golem: { name: 'Каменный голем', level: 3, hp: 210, sight: 2, loot: ['quartz', 'iron-ore'] },
  ent: { name: 'Древний энт', level: 5, hp: 320, sight: 3, loot: ['ancient-wood'] },
};
export type Species = keyof typeof worldSpecies;
export interface WorldMonster { kind: Species; position: WorldPosition; chasing: boolean; contact: boolean }

function stand(region: WorldRegion, x: number, y: number, z: number) {
  return y > 0 && y + 1 < region.size.y && x >= 0 && z >= 0 && x < region.size.x && z < region.size.z
    && worldVoxelSolid(region, { x, y: y - 1, z }) && !worldBlockAt(region, { x, y, z }) && !worldBlockAt(region, { x, y: y + 1, z });
}
interface HabitatSite {
  position: WorldPosition;
  surface: string;
}

const horizontalDistance = (a: Pick<WorldPosition, 'x' | 'z'>, b: Pick<WorldPosition, 'x' | 'z'>) =>
  Math.hypot(a.x - b.x, a.z - b.z);

function habitatSites(region: WorldRegion, biome: WorldBiome) {
  const trunks = new Set(biome.trees.map(tree => tree.trunkBlockId));
  const crowns = new Set(biome.trees.map(tree => tree.crownBlockId));
  const trees: Pick<VoxelPosition, 'x' | 'z'>[] = [];
  const sites: HabitatSite[] = [];
  for (let x = 1; x < region.size.x - 1; x++) for (let z = 1; z < region.size.z - 1; z++) {
    for (let y = region.size.y - 1; y > 0; y--) {
      const block = worldBlockAt(region, { x, y, z });
      if (!block || crowns.has(block)) continue;
      if (trunks.has(block)) trees.push({ x: x + .5, z: z + .5 });
      else if (stand(region, x, y + 1, z)) sites.push({ position: { x: x + .5, y: y + 1, z: z + .5 }, surface: block });
      break;
    }
  }
  return { sites, trees };
}

function mountainResource(region: WorldRegion, position: WorldPosition, scale: number, granite: string, ores: Set<string>) {
  const feet = worldVoxel(position);
  const reach = Math.min(Math.ceil(1.5 / scale), Math.max(region.size.x, region.size.y, region.size.z));
  let best = Infinity;
  for (let x = Math.max(0, feet.x - reach); x <= Math.min(region.size.x - 1, feet.x + reach); x++) {
    for (let z = Math.max(0, feet.z - reach); z <= Math.min(region.size.z - 1, feet.z + reach); z++) {
      for (let y = Math.max(0, feet.y - reach); y <= Math.min(region.size.y - 1, feet.y + reach); y++) {
        const gap = Math.hypot(x + .5 - position.x, y + .5 - position.y, z + .5 - position.z) * scale;
        if (gap > 1.5) continue;
        const voxel = { x, y, z };
        const block = worldBlockAt(region, voxel);
        if (!block || (block !== granite && !ores.has(block))) continue;
        if (!voxelNeighbors(voxel).some(face => insideRegion(region, face) && worldBlockAt(region, face) === null)) continue;
        best = Math.min(best, gap + (ores.has(block) ? 0 : 2));
      }
    }
  }
  return best;
}

export function populateRegion(region: WorldRegion, biome: WorldBiome, catalog: WorldCatalog, hero: WorldPosition, scale: number) {
  const { sites, trees } = habitatSites(region, biome);
  const mountain = biome.relief;
  const mineable = new Set(catalog.blocks.filter(block => block.harvest?.resourceType === 'mineral').map(block => block.id));
  const ores = new Set(biome.veins.map(vein => vein.blockId).filter(id => mineable.has(id)));
  const candidates = sites.filter(site => horizontalDistance(site.position, hero) * scale >= 5).map(site => {
    const { position, surface } = site;
    const forest = surface === biome.surfaceBlockId;
    const nearbyTrees = forest ? trees.filter(tree => horizontalDistance(position, tree) * scale <= 3).length : 0;
    const opening = forest && !trees.some(tree => horizontalDistance(position, tree) * scale <= 1.5);
    const rock = mountain && (surface === mountain.graniteBlockId || surface === mountain.snowBlockId)
      ? mountainResource(region, position, scale, mineable.has(mountain.graniteBlockId) ? mountain.graniteBlockId : '', ores)
      : Infinity;
    return { position, forest, nearbyTrees, opening, rock };
  });
  const monsters: WorldMonster[] = [];
  // Pick habitats with the fewest suitable places first.
  for (const kind of ['golem', 'ent', 'boar', 'wolf'] as const) {
    const score = (site: typeof candidates[number]) => {
      switch (kind) {
        case 'golem': return site.rock;
        case 'ent': return site.forest && site.nearbyTrees >= 4 ? -site.nearbyTrees : Infinity;
        case 'boar': return site.forest && site.nearbyTrees >= 2 ? Math.abs(site.nearbyTrees - 3) : Infinity;
        case 'wolf': return site.opening && site.nearbyTrees <= 2 && horizontalDistance(site.position, hero) * scale > worldSpecies.wolf.sight
          ? site.nearbyTrees : Infinity;
      }
    };
    const position = candidates.map(site => {
      const tie = worldSeed(region.seed, `habitat:${kind}:${site.position.x}:${site.position.z}`) / 0x100000000;
      return { position: site.position, score: score(site) + tie * .25 };
    }).filter(site => Number.isFinite(site.score) && monsters.every(mob => horizontalDistance(mob.position, site.position) * scale > 4))
      .sort((a, b) => a.score - b.score)[0]?.position;
    if (position) monsters.push({ kind, position, chasing: false, contact: false });
  }
  return { monsters, golemGuardPost: monsters.find(mob => mob.kind === 'golem')?.position };
}

export const worldMonsterStepMs = 350;
export const worldIdleIntervalMs = 400;
const directions = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
const distance = (a: WorldPosition, b: WorldPosition) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const cellKey = ({ x, y, z }: WorldPosition) => `${Math.floor(x)}:${y}:${Math.floor(z)}`;

function neighbor(region: WorldRegion, from: WorldPosition, [dx, dz]: typeof directions[number]) {
  const x = Math.floor(from.x) + dx;
  const z = Math.floor(from.z) + dz;
  for (const y of [from.y, from.y + 1, from.y - 1]) {
    if (!stand(region, x, y, z)) continue;
    if (y > from.y && worldBlockAt(region, worldVoxel({ ...from, y: y + 1 }))) continue;
    if (y < from.y && worldBlockAt(region, { x, y: from.y + 1, z })) continue;
    return { x: x + .5, y, z: z + .5 };
  }
}

function contact(region: WorldRegion, hero: WorldPosition, monster: WorldPosition, scale: number) {
  return distance(hero, monster) * scale <= 1.5
    && worldBlockVisible(region, hero, worldVoxel({ ...monster, y: monster.y + 1 }), scale);
}

function routeStep(region: WorldRegion, from: WorldPosition, target: WorldPosition, occupied: Set<string>,
  reached: (position: WorldPosition) => boolean, canVisit: (position: WorldPosition) => boolean) {
  const seen = new Set([cellKey(from)]);
  const queue: { position: WorldPosition; first?: WorldPosition }[] = [{ position: from }];
  let bestDistance = distance(from, target);
  let bestStep: WorldPosition | undefined;
  // Search a bounded number of walkable cells on the current terrain, including player edits.
  const limit = 512;
  for (let index = 0; index < queue.length; index++) {
    const { position, first } = queue[index];
    if (first && reached(position)) return first;
    const gap = distance(position, target);
    if (first && gap < bestDistance) { bestDistance = gap; bestStep = first; }
    for (const direction of directions) {
      if (queue.length >= limit) break;
      const next = neighbor(region, position, direction);
      if (!next) continue;
      const key = cellKey(next);
      if (seen.has(key) || occupied.has(key) || !canVisit(next)) continue;
      seen.add(key);
      queue.push({ position: next, first: first ?? next });
    }
  }
  return bestStep;
}

export function advanceMonsters(region: WorldRegion, mobs: WorldMonster[], hero: WorldPosition, scale: number, step?: number) {
  const occupied = new Set(mobs.map(mob => cellKey(mob.position)));
  const eyes = { ...hero, y: hero.y + worldMovementRules.heightMeters / scale * .9 };
  for (const mob of mobs) {
    // When a block below a creature is mined, settle onto the next valid surface.
    let p = mob.position;
    occupied.delete(cellKey(p));
    if (step !== undefined) {
      const { x, z } = worldVoxel(p);
      let y = Math.floor(p.y);
      while (y > 1 && !worldBlockAt(region, { x, y: y - 1, z })) y--;
      if (stand(region, x, y, z) && !occupied.has(cellKey({ x, y, z }))) p = { ...p, y };
    }
    const sight = worldSpecies[mob.kind].sight;
    const post = mob.kind === 'golem' ? region.golemGuardPost : undefined;
    const inTerritory = (position: WorldPosition) => !post || horizontalDistance(post, position) * scale <= 3
      && Math.abs(post.y - position.y) * scale <= 2;
    const canVisit = (position: WorldPosition) => inTerritory(position) && distance(hero, position) * scale >= .5;
    mob.chasing = sight > 0 && inTerritory(hero) && distance(p, hero) * scale <= sight
      && (mob.chasing || worldLineOfSight(region, eyes, { ...p, y: p.y + 1.5 }));
    if (step !== undefined && !(mob.chasing && contact(region, hero, p, scale))) {
      if (mob.chasing) {
        p = routeStep(region, p, hero, occupied, position => contact(region, hero, position, scale), canVisit) ?? p;
      } else if (post) {
        if (cellKey(p) !== cellKey(post))
          p = routeStep(region, p, post, occupied, position => cellKey(position) === cellKey(post), canVisit) ?? p;
      }
      else if (step % 4 === 0 && !contact(region, hero, p, scale)) {
        const heading = Math.floor(step / 4) % directions.length;
        for (let offset = 0; offset < directions.length; offset++) {
          const next = neighbor(region, p, directions[(heading + offset) % directions.length]);
          if (!next || occupied.has(cellKey(next)) || distance(hero, next) * scale < .5) continue;
          p = next;
          break;
        }
      }
    }
    mob.position = p;
    mob.contact = (!post || mob.chasing) && contact(region, hero, p, scale);
    occupied.add(cellKey(p));
  }
}
