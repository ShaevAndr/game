import { campfireBlock } from './camp';
import { worldSeed } from './random';
import { closedTreasureBlock, type WorldSiteKind } from './sites';
import type { VoxelPosition, WorldSite } from './types';

interface SiteTerrain {
  size: VoxelPosition;
  spawn: VoxelPosition;
  stone: string;
  surface: string;
  set: (position: VoxelPosition, block: string | null) => void;
  get: (position: VoxelPosition) => string | null;
}

export function buildWorldSite(kind: WorldSiteKind, seed: number, terrain: SiteTerrain, campfireAvailable: boolean): WorldSite {
  const { spawn, size, stone, surface } = terrain;
  const heading = worldSeed(seed, 'site-heading') % 4;
  const forward = [{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }][heading];
  const distance = Math.min(13, Math.floor(Math.min(size.x, size.z) / 2) - 7);
  const ground = Math.max(6, spawn.y);
  const at = (u: number, v: number, y: number): VoxelPosition => ({
    x: spawn.x + (distance + v) * forward.x - u * forward.z,
    y,
    z: spawn.z + (distance + v) * forward.z + u * forward.x,
  });
  const put = (u: number, v: number, y: number, block: string | null) => terrain.set(at(u, v, y), block);
  function shapeColumn(u: number, v: number, floor: number, block: string) {
    // Preserve native geology under the structure wherever it already fills the column.
    for (let y = 1; y < floor - 1; y++) if (!terrain.get(at(u, v, y))) put(u, v, y, stone);
    put(u, v, floor - 1, block);
    for (let y = floor; y < size.y; y++) put(u, v, y, null);
  }

  for (let step = 2; step < distance - 4; step++) {
    const floor = Math.round(spawn.y + (ground - spawn.y) * (step - 1) / (distance - 5));
    for (let u = -2; u <= 2; u++) shapeColumn(u, step - distance, floor, u === 0 ? 'masonry' : surface);
  }
  for (let v = -4; v <= 6; v++) for (let u = -4; u <= 4; u++) {
    shapeColumn(u, v, ground, v <= -3 && u === 0 ? 'masonry' : surface);
  }

  let chest = at(0, 3, ground);
  if (kind === 'hut') {
    for (let v = -2; v <= 4; v++) for (let u = -3; u <= 3; u++) {
      put(u, v, ground - 1, 'planks');
      if (!(u === 3 && v >= 3)) put(u, v, ground + 4, 'planks');
      const wall = Math.abs(u) === 3 || v === -2 || v === 4;
      if (!wall || v === -2 && Math.abs(u) <= 1) continue;
      for (let y = 0; y < 4; y++) {
        if (Math.abs(u) === 3 && y === 2 && v === 1 || u === 3 && v === 4 && y >= 2) continue;
        put(u, v, ground + y, 'planks');
      }
    }
  } else if (kind === 'temple') {
    for (let v = -2; v <= 5; v++) for (let u = -3; u <= 3; u++) put(u, v, ground - 1, 'masonry');
    for (const [u, v, height] of [[-3, -2, 4], [3, -2, 3], [-3, 1, 2], [3, 1, 4], [-3, 4, 4], [3, 4, 1]]) {
      for (let y = 0; y < height; y++) put(u, v, ground + y, 'masonry');
    }
    for (let u = -2; u <= 2; u++) put(u, 5, ground, 'masonry');
    chest = at(0, 4, ground);
  } else if (kind === 'bandit-camp') {
    for (let v = 2; v <= 5; v++) for (let u = -3; u <= 3; u++) {
      put(u, v, ground + 4, 'planks');
      if (Math.abs(u) === 3 || v === 5) for (let y = 0; y < 4; y++) put(u, v, ground + y, 'planks');
    }
    for (const u of [-3, 3]) for (let v = -2; v <= 0; v++) put(u, v, ground, 'planks');
    if (campfireAvailable) put(-2, 0, ground, campfireBlock.id);
  } else {
    const masonry = kind === 'dungeon';
    const rock = masonry ? 'masonry' : stone;
    for (let v = -2; v <= 6; v++) for (let u = -4; u <= 4; u++) {
      const wallTop = kind === 'cave' ? ground + 4 + worldSeed(seed, `cave-roof:${u}:${v}`) % 2 : ground + 4;
      for (let y = ground; y <= wallTop; y++) put(u, v, y, rock);
      const chamber = v >= 2 && v <= 5 && Math.abs(u) <= 3;
      const tunnel = v <= 1 && Math.abs(u) <= 1;
      if (!chamber && !tunnel) continue;
      const floor = ground - Math.min(4, v + 3);
      put(u, v, floor - 1, kind === 'mine' ? 'planks' : rock);
      for (let y = floor; y < ground + 4; y++) put(u, v, y, null);
    }
    if (kind === 'mine') {
      for (const u of [-3, 3]) for (const v of [3, 4]) put(u, v, ground - 3, 'copper-vein');
      for (const v of [-2, 1]) for (const u of [-2, 2]) {
        const floor = ground - Math.min(4, v + 3);
        for (let y = floor; y <= ground + 2; y++) put(u, v, y, 'planks');
      }
    }
    if (masonry) for (const u of [-2, 2]) put(u, 4, ground - 4, 'masonry');
    chest = at(0, 5, ground - 4);
  }
  terrain.set(chest, closedTreasureBlock.id);
  return { kind, chest, approach: at(0, -4, ground), opened: false };
}
