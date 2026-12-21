import { worldBlockVisible, worldLineOfSight, worldMovementRules, worldVoxel } from './movement';
import { worldBlockAt, worldVoxelSolid } from './voxels';
import type { WorldPosition, WorldRegion } from './types';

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
export function populateRegion(region: WorldRegion, hero: WorldPosition, scale: number) {
  const sites: WorldPosition[] = [];
  for (let x = 1; x < region.size.x - 1; x++) for (let z = 1; z < region.size.z - 1; z++) {
    if (Math.hypot(x + .5 - hero.x, z + .5 - hero.z) * scale < 5) continue;
    for (let y = region.size.y - 2; y > 0; y--) {
      const floor = worldBlockAt(region, { x, y: y - 1, z });
      if (!floor) continue;
      if (['grass', 'stone', 'snow', 'granite', 'scree'].includes(floor) && stand(region, x, y, z)) sites.push({ x: x + .5, y, z: z + .5 });
      break;
    }
  }
  const mobs: WorldMonster[] = [];
  for (const kind of Object.keys(worldSpecies) as Species[]) {
    const score = (p: WorldPosition) => kind === 'golem' ? -p.y : kind === 'ent' ? p.y :
      Math.hypot(p.x - hero.x, p.z - hero.z) + Math.abs(p.y - hero.y) + (kind === 'wolf' && p.z < hero.z ? 10 : 0);
    const position = sites.filter(p => (kind !== 'wolf' || Math.hypot(p.x - hero.x, p.z - hero.z) * scale > worldSpecies.wolf.sight)
      && mobs.every(m => Math.hypot(m.position.x - p.x, m.position.z - p.z) * scale > 4))
      .sort((a, b) => score(a) - score(b))[0];
    if (position) mobs.push({ kind, position, chasing: false, contact: false });
  }
  return mobs;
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

function chaseStep(region: WorldRegion, from: WorldPosition, hero: WorldPosition, scale: number, occupied: Set<string>) {
  const seen = new Set([cellKey(from)]);
  const queue: { position: WorldPosition; first?: WorldPosition }[] = [{ position: from }];
  let bestDistance = distance(from, hero);
  let bestStep: WorldPosition | undefined;
  // Search a bounded number of walkable cells on the current terrain, including player edits.
  const limit = 512;
  for (let index = 0; index < queue.length; index++) {
    const { position, first } = queue[index];
    if (first && contact(region, hero, position, scale)) return first;
    const gap = distance(position, hero);
    if (first && gap < bestDistance) { bestDistance = gap; bestStep = first; }
    for (const direction of directions) {
      if (queue.length >= limit) break;
      const next = neighbor(region, position, direction);
      if (!next) continue;
      const key = cellKey(next);
      if (seen.has(key) || occupied.has(key) || distance(hero, next) * scale < .5) continue;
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
    mob.chasing = sight > 0 && distance(p, hero) * scale <= sight
      && (mob.chasing || worldLineOfSight(region, eyes, { ...p, y: p.y + 1.5 }));
    if (step !== undefined && !contact(region, hero, p, scale)) {
      if (mob.chasing) p = chaseStep(region, p, hero, scale, occupied) ?? p;
      else if (step % 4 === 0) {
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
    mob.contact = contact(region, hero, p, scale);
    occupied.add(cellKey(p));
  }
}
