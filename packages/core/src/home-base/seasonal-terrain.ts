import { worldSeed } from '../world/random';
import type { VoxelPosition } from '../world/types';
import { homeBaseBlockDefinitionSchema, homeBaseSceneBuilds, seasonalHomeBaseBlocks,
  type HomeBaseBlockDefinition, type HomeBaseGenerationRole, type HomeBaseSeason } from './catalog';
import { homeBaseEntrance, homeBaseSeasonalMacroPlot, homeBaseTerrainKey, homeBaseTerrainReader,
  isSeasonalHomeBaseSingleton, seasonalHomeBaseObjectPosition, seasonalHomeBaseSubdivision,
  type HomeBaseTerrain, type HomeBaseTerrainCell } from './terrain';

const { size, minY } = homeBaseSeasonalMacroPlot;
const fordZ = 10;
const trees = [[4, 6], [3, 21], [14, 14], [16, 26], [27, 8], [28, 26], [20, 28]];
const hillHeight = (x: number, z: number) => Math.max(0, Math.round(7 - .8 * Math.hypot(x - 22, (z - 20) * .95)));

/** The first child is also the anchor for objects and the loot-bearing child of a volume. */
export function seasonalHomeBaseChildPositions(oldPosition: VoxelPosition): VoxelPosition[] {
  const { x, y, z } = seasonalHomeBaseObjectPosition(oldPosition);
  const positions: VoxelPosition[] = [];
  for (let dy = 0; dy < seasonalHomeBaseSubdivision; dy++) {
    for (let dz = 0; dz < seasonalHomeBaseSubdivision; dz++) {
      for (let dx = 0; dx < seasonalHomeBaseSubdivision; dx++) {
        positions.push({ x: x + dx, y: y + dy, z: z + dz });
      }
    }
  }
  return positions;
}

function carveFordSteps(terrain: HomeBaseTerrain, cells: Map<string, HomeBaseTerrainCell>) {
  const at = homeBaseTerrainReader(terrain);
  for (let x = 0; x < size.x; x++) {
    if (at({ x, y: -1, z: fordZ })?.generation?.role !== 'stream') continue;
    for (const direction of [-1, 1]) {
      const bank = { x: x + direction, y: -1, z: fordZ };
      const meadow = { x: x + 2 * direction, y: 0, z: fordZ };
      if (at(bank)?.generation?.role !== 'rock' || at({ ...bank, y: 0 }) ||
          at(meadow)?.generation?.role !== 'rock' || at({ ...meadow, y: 1 })) continue;
      // Lower the river-facing edge of each rise by one child. The crossing
      // retains its stream cells and occupies no space formerly open to builds.
      for (const edge of [bank, meadow]) {
        const base = seasonalHomeBaseObjectPosition(edge);
        for (let dz = 0; dz < seasonalHomeBaseSubdivision; dz++) {
          const position = { x: base.x + (direction < 0 ? 1 : 0), y: base.y + 1, z: base.z + dz };
          cells.set(homeBaseTerrainKey(position), { position, kind: 'air' });
        }
      }
    }
  }
}

export function subdivideSeasonalHomeBaseTerrain(oldTerrain: HomeBaseTerrain): HomeBaseTerrain {
  if (!oldTerrain.season || oldTerrain.subdivision === seasonalHomeBaseSubdivision) return oldTerrain;
  const materials = new Map(oldTerrain.materials.map(material => [material.kind, material]));
  const cells = new Map<string, HomeBaseTerrainCell>();
  for (const { position: oldPosition, kind } of oldTerrain.cells) {
    const singleton = isSeasonalHomeBaseSingleton(materials.get(kind));
    seasonalHomeBaseChildPositions(oldPosition).forEach((position, index) => {
      cells.set(homeBaseTerrainKey(position), { position, kind: singleton && index !== 0 ? 'air' : kind });
    });
  }
  carveFordSteps(oldTerrain, cells);
  return {
    ...oldTerrain,
    subdivision: seasonalHomeBaseSubdivision,
    layers: oldTerrain.layers.map(({ minY, maxY, kind }) => ({
      minY: minY * seasonalHomeBaseSubdivision,
      maxY: (maxY + 1) * seasonalHomeBaseSubdivision - 1,
      kind,
    })),
    cells: [...cells.values()],
  };
}

export function generateSeasonalHomeBaseTerrain(
  characterId: string, season: HomeBaseSeason, blocks: readonly HomeBaseBlockDefinition[] = seasonalHomeBaseBlocks,
): HomeBaseTerrain & { season: HomeBaseSeason } {
  const materials = blocks.map(block => homeBaseBlockDefinitionSchema.parse(block))
    .filter(block => !block.generation || block.generation.seasons.includes(season))
    .sort((a, b) => a.kind.localeCompare(b.kind, 'en'));
  const kinds = new Set<string>();
  const roles = new Map<HomeBaseGenerationRole, string[]>();
  for (const { kind, generation } of materials) {
    if (kinds.has(kind)) throw new Error(`Повтор вида блока: ${kind}`);
    kinds.add(kind);
    if (!generation) continue;
    const variants = roles.get(generation.role) ?? [];
    variants.push(kind);
    roles.set(generation.role, variants);
  }
  const seed = worldSeed(0, characterId.toLowerCase());
  const streamCenter = (z: number) => 8 + Math.round(2 * Math.sin((z - seed % 5) / 4.5));
  const materialAt = (role: HomeBaseGenerationRole, key: string) => {
    const variants = roles.get(role);
    if (!variants) throw new Error(`Отсутствует материал для ${role} (${season})`);
    return variants[worldSeed(seed, key) % variants.length];
  };
  const rock = materialAt('rock', 'strata');
  const layers = [
    { minY, maxY: minY, kind: materialAt('bedrock', 'strata') },
    { minY: minY + 1, maxY: 0, kind: rock },
  ];
  const cells = new Map<string, HomeBaseTerrainCell>();
  const set = (position: VoxelPosition, kind: string) => {
    cells.set(homeBaseTerrainKey(position), { position, kind });
  };
  const put = (position: VoxelPosition, role: HomeBaseGenerationRole) => {
    const kind = materialAt(role, homeBaseTerrainKey(position));
    if (kind === rock && position.y <= 0) cells.delete(homeBaseTerrainKey(position));
    else set(position, kind);
  };

  for (let x = 0; x < size.x; x++) for (let z = 0; z < size.z; z++) {
    const bankDistance = Math.abs(x - streamCenter(z));
    const inStream = bankDistance <= 1;
    const onBank = bankDistance === 2;
    const atFord = Math.abs(z - fordZ) <= 1 && bankDistance <= 3;
    const top = inStream ? -2 : onBank ? -1 : hillHeight(x, z);
    for (let y = top + 1; y <= 0; y++) set({ x, y, z }, 'air');
    for (let y = 1; y < top - 1; y++) put({ x, y, z }, 'rock');
    put({ x, y: top - 1, z }, 'subsoil');
    put({ x, y: top, z }, atFord ? 'rock' : inStream ? 'subsoil' : 'surface');
    const above = { x, y: top + 1, z };
    if (inStream) {
      put(above, 'stream');
    } else if (!atFord && !homeBaseEntrance(above, homeBaseSeasonalMacroPlot)) {
      const variation = worldSeed(seed, `plants:${x}:${z}`);
      if (onBank && variation % 3 === 0) put(above, 'reeds');
      else if (variation % 17 < 3) put(above, 'ground-cover');
    }
  }

  // The meadow and the three-macro-cell-wide cave entrance share a floor.
  for (let z = 8; z <= 22; z++) {
    const chamber = z >= 18;
    for (let x = chamber ? 20 : 21; x <= (chamber ? 24 : 23); x++) {
      put({ x, y: 0, z }, 'rock');
      const clearance = chamber && hillHeight(x, z) >= 6 ? 5 : 4;
      for (let y = 1; y <= clearance; y++) cells.delete(homeBaseTerrainKey({ x, y, z }));
    }
  }
  for (const y of [1, 2]) {
    put({ x: 19, y, z: 20 }, 'opal-deposit');
    put({ x: 25, y, z: 21 }, 'quartz-deposit');
  }
  put({ x: 20, y: 1, z: 20 + seed % 3 }, 'chest');
  put({ x: 24, y: 1, z: 22 }, 'artifact');
  put({ x: 12 + seed % 4, y: -4 - seed % 2, z: 22 + seed % 4 }, 'chest');

  for (const [x, z] of trees) {
    if (Math.abs(x - streamCenter(z)) <= 2) continue;
    const top = hillHeight(x, z);
    for (let y = top + 1; y <= top + 4; y++) put({ x, y, z }, 'tree-trunk');
    for (let dy = 3; dy <= 5; dy++) {
      const radius = dy === 5 ? 1 : 2;
      for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
        if (Math.abs(dx) + Math.abs(dz) > radius + (dy === 3 ? 1 : 0)) continue;
        const point = { x: x + dx, y: top + dy, z: z + dz };
        if (!cells.has(homeBaseTerrainKey(point))) put(point, 'tree-canopy');
      }
    }
  }
  const terrain = { season, layers, cells: [...cells.values()], materials };
  homeBaseSceneBuilds(terrain);
  return { ...subdivideSeasonalHomeBaseTerrain(terrain), season };
}
