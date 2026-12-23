import { worldSeed } from '../world/random';
import type { VoxelPosition } from '../world/types';
import type { HomeBaseBlockDefinition, HomeBaseSeason } from './catalog';

export { homeBaseTreasure } from './catalog';

export const homeBaseMinY = -12;
export const homeBasePlot = {
  size: { x: 32, y: 18, z: 32 },
  minY: homeBaseMinY,
  spawn: { x: 16.5, y: 1, z: 16.5 },
  blockSizeMeters: .5,
};

export const seasonalHomeBaseSubdivision = 2;
export const homeBaseSeasonalMacroPlot = {
  ...homeBasePlot,
  blockSizeMeters: 1.5,
  spawn: { x: 22.5, y: 1, z: 6.5 },
};

function scalePosition({ x, y, z }: VoxelPosition, scale: number): VoxelPosition {
  return { x: x * scale, y: y * scale, z: z * scale };
}

export const homeBaseSeasonalPlot = {
  size: scalePosition(homeBaseSeasonalMacroPlot.size, seasonalHomeBaseSubdivision),
  minY: homeBaseSeasonalMacroPlot.minY * seasonalHomeBaseSubdivision,
  spawn: scalePosition(homeBaseSeasonalMacroPlot.spawn, seasonalHomeBaseSubdivision),
  blockSizeMeters: homeBaseSeasonalMacroPlot.blockSizeMeters / seasonalHomeBaseSubdivision,
};

const materials = [
  { kind: 'grass', name: 'Дёрн', color: '#789257', maxHp: 10, preferredToolClassId: 'pickaxe' },
  { kind: 'soil', name: 'Земля', color: '#896345', maxHp: 12, preferredToolClassId: 'pickaxe' },
  { kind: 'stone', name: 'Каменная порода', color: '#7c858a', maxHp: 20, preferredToolClassId: 'pickaxe' },
  { kind: 'opal', name: 'Опаловая руда', color: '#b578d5', maxHp: 32, preferredToolClassId: 'pickaxe' },
  { kind: 'bedrock', name: 'Скальное основание', color: '#414653', maxHp: 0 },
  { kind: 'treasure', name: 'Тайник с сокровищами', color: '#ac793d', maxHp: 0 },
] as const;

export type HomeBaseTerrainMaterial = Pick<HomeBaseBlockDefinition, 'kind' | 'name' | 'color' | 'maxHp'> &
  Partial<Omit<HomeBaseBlockDefinition, 'kind' | 'name' | 'color' | 'maxHp'>> & { preferredToolClassId?: string };
export type HomeBaseTerrainKind = string;
export type HomeBaseTerrainCell = { position: VoxelPosition; kind: HomeBaseTerrainKind };
export interface HomeBaseTerrainChange { position: VoxelPosition; hp: number }
export interface HomeBaseTerrain {
  season?: HomeBaseSeason;
  subdivision?: typeof seasonalHomeBaseSubdivision;
  layers: { minY: number; maxY: number; kind: HomeBaseTerrainKind }[];
  cells: HomeBaseTerrainCell[];
  materials: readonly HomeBaseTerrainMaterial[];
}

const layers: HomeBaseTerrain['layers'] = [
  { minY: homeBaseMinY, maxY: homeBaseMinY, kind: 'bedrock' },
  { minY: homeBaseMinY + 1, maxY: -3, kind: 'stone' },
  { minY: -2, maxY: -1, kind: 'soil' },
  { minY: 0, maxY: 0, kind: 'grass' },
];
const sectors = [{ x: 4, z: 4 }, { x: 21, z: 4 }, { x: 4, z: 21 }, { x: 21, z: 21 }];
const opalPositions = [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 1, z: 0 },
  { x: 2, y: 0, z: 1 }, { x: 2, y: -1, z: 1 }];
export const homeBaseTerrainKey = ({ x, y, z }: VoxelPosition) => `${x}:${y}:${z}`;

type Stamp = (position: VoxelPosition, kind: HomeBaseTerrainKind) => void;
type Sector = { x: number; z: number };
type Variation = (key: string) => number;

function stampCave(origin: Sector, variation: Variation, set: Stamp) {
  const floor = -9 + variation('height') % 2;
  for (let x = 0; x < 7; x++) for (let z = 0; z < 6; z++) {
    if ((x === 0 || x === 6) && (z === 0 || z === 5)) continue;
    for (let y = floor; y < floor + 4; y++) set({ x: origin.x + x, y, z: origin.z + z }, 'air');
  }
  set({ x: origin.x + 4, y: floor, z: origin.z + 3 }, 'treasure');
}

function stampCache(origin: Sector, variation: Variation, set: Stamp) {
  set({ ...origin, y: -4 - variation('height') % 2 }, 'treasure');
}

function stampOpal(origin: Sector, variation: Variation, set: Stamp) {
  const y = -6 - variation('height') % 3;
  const turn = variation('orientation') % 2 === 0;
  for (const point of opalPositions) {
    set({ x: origin.x + (turn ? point.z : point.x), y: y + point.y,
      z: origin.z + (turn ? point.x : point.z) }, 'opal');
  }
}

const components = [
  { tag: 'cave', stamp: stampCave },
  { tag: 'cache', stamp: stampCache },
  { tag: 'opal', stamp: stampOpal },
];

/** Components stamp overrides onto the strata in distinct sectors. A hero's layout is stable across visits. */
export function generateHomeBaseTerrain(characterId: string): HomeBaseTerrain {
  const seed = worldSeed(0, characterId.toLowerCase());
  const ordered = sectors.map((sector, i) => ({ sector, order: worldSeed(seed, `sector:${i}`) }))
    .sort((a, b) => a.order - b.order).map(entry => entry.sector);
  const cells = new Map<string, HomeBaseTerrainCell>();
  const set: Stamp = (position, kind) => { cells.set(homeBaseTerrainKey(position), { position, kind }); };
  components.forEach(({ tag, stamp }, i) => {
    const variation: Variation = key => worldSeed(seed, `${tag}:${key}`);
    stamp({ x: ordered[i].x + variation('x') % 3, z: ordered[i].z + variation('z') % 3 }, variation, set);
  });
  return { layers, cells: [...cells.values()], materials };
}

export function homeBaseTerrainPlot(terrain: HomeBaseTerrain) {
  if (!terrain.season) return homeBasePlot;
  return terrain.subdivision === seasonalHomeBaseSubdivision ? homeBaseSeasonalPlot : homeBaseSeasonalMacroPlot;
}

export function homeBaseContains({ x, y, z }: VoxelPosition, { size, minY } = homeBasePlot) {
  return x >= 0 && x < size.x && y >= minY && y < size.y && z >= 0 && z < size.z;
}

export function homeBaseEntrance({ x, z }: VoxelPosition, { spawn } = homeBasePlot, subdivision = 1) {
  return Math.abs(x + .5 - spawn.x) < 1.5 * subdivision && Math.abs(z + .5 - spawn.z) < 1.5 * subdivision;
}

export function seasonalHomeBaseObjectPosition(position: VoxelPosition): VoxelPosition {
  return scalePosition(position, seasonalHomeBaseSubdivision);
}

export function isSeasonalHomeBaseSingleton(material: HomeBaseTerrainMaterial | undefined) {
  const role = material?.generation?.role;
  return role === 'chest' || role === 'artifact' || role === 'reeds' || role === 'ground-cover';
}

export function homeBaseTerrainReader(terrain: HomeBaseTerrain, changes: readonly HomeBaseTerrainChange[] = []) {
  const plot = homeBaseTerrainPlot(terrain);
  const cells = new Map(terrain.cells.map(cell => [homeBaseTerrainKey(cell.position), cell.kind]));
  const health = new Map(changes.map(cell => [homeBaseTerrainKey(cell.position), cell.hp]));
  const definitions = new Map(terrain.materials.map(material => [material.kind, material]));
  return (position: VoxelPosition) => {
    if ((!terrain.season && position.y > 0) || !homeBaseContains(position, plot)) return undefined;
    const key = homeBaseTerrainKey(position);
    if (health.get(key) === 0) return undefined;
    const kind = cells.get(key) ?? terrain.layers.find(layer => position.y >= layer.minY && position.y <= layer.maxY)?.kind;
    if (!kind || kind === 'air') return undefined;
    const material = definitions.get(kind);
    if (!material) return undefined;
    const hp = health.get(key) ?? material.maxHp;
    // Implicit layers and volumetric overrides share the same loot-bearing child.
    if (terrain.subdivision === seasonalHomeBaseSubdivision && material.drops?.length &&
        !isSeasonalHomeBaseSingleton(material) &&
        (position.x % 2 !== 0 || position.y % 2 !== 0 || position.z % 2 !== 0)) {
      return { ...material, hp, drops: [] };
    }
    return { ...material, hp };
  };
}

export function homeBaseTerrainLoot(kind: HomeBaseTerrainMaterial['kind']) {
  if (kind === 'opal') return [{ itemId: 'opal-ore', quantity: 1 }];
  if (kind === 'stone') return [{ itemId: 'flint', quantity: 1 }];
  return kind === 'grass' || kind === 'soil' ? [{ itemId: 'peat', quantity: 1 }] : [];
}
