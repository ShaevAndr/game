import { worldBlockVisible, worldVoxel } from './movement';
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
    const position = sites.filter(p => mobs.every(m => Math.hypot(m.position.x - p.x, m.position.z - p.z) * scale > 4))
      .sort((a, b) => score(a) - score(b))[0];
    if (position) mobs.push({ kind, position, chasing: false, contact: false });
  }
  return mobs;
}

export function advanceMonsters(region: WorldRegion, mobs: WorldMonster[], hero: WorldPosition, scale: number, sequence: number, count: number) {
  for (const mob of mobs) {
    const p = mob.position, dx = hero.x - p.x, dz = hero.z - p.z;
    const distance = () => Math.hypot(hero.x - p.x, hero.z - p.z, hero.y - p.y) * scale;
    mob.chasing = worldSpecies[mob.kind].sight > 0 && distance() <= worldSpecies[mob.kind].sight;
    const period = mob.chasing ? 6 : 24;
    if (Math.floor(sequence / period) > Math.floor((sequence - count) / period) && distance() > 1) {
      const patrol = [[1,0],[0,1],[-1,0],[0,-1]][Math.floor(sequence / period) % 4];
      const steps = [[Math.sign(dx), 0], [0, Math.sign(dz)]];
      if (Math.abs(dz) > Math.abs(dx)) steps.reverse();
      for (const [a,b] of mob.chasing ? steps : [patrol]) {
        if (!a && !b) continue;
        const x = Math.floor(p.x) + a, z = Math.floor(p.z) + b;
        const y = [p.y, p.y + 1, p.y - 1].find(h => stand(region, x, h, z));
        if (y === undefined) continue;
        Object.assign(p, { x: x + .5, y, z: z + .5 }); break;
      }
    }
    mob.contact = distance() <= 1.5 && worldBlockVisible(region, hero, worldVoxel({ ...p, y: p.y + 1 }), scale);
  }
}
