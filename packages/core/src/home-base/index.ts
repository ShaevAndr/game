import { z } from 'zod';
import { initialWorldCatalog } from '../world/catalog';
import { voxelLineOfSight, worldBlockReachable, worldBodyCollides, worldBodyIntersects, worldMovementRules, worldVoxel, type WorldSolid } from '../world/movement';
import type { VoxelPosition, WorldPosition, WorldTool } from '../world/types';
import type { WorldView } from '../world/view';
import { sameVoxel, voxelDistance, voxelNeighbors } from '../world/voxels';
import { classicHomeBaseKinds, homeBaseBuildKinds, homeBaseBuilds, homeBaseSceneBuilds, homeBaseSeasonSchema, type HomeBaseBuild } from './catalog';
import { homeBaseContains, homeBaseEntrance, homeBaseTerrainKey, homeBaseTerrainLoot, homeBaseTerrainPlot,
  homeBaseTerrainReader, type HomeBaseTerrain, type HomeBaseTerrainChange, type HomeBaseTerrainMaterial } from './terrain';

export { homeBaseBuilds, homeBaseSceneBuilds, homeBaseSeasonSchema, homeBaseBlockDefinitionSchema, homeBaseBlockGroupSchema,
  seasonalHomeBaseBlocks, seasonalHomeBaseBuilds, seasonalHomeBaseGroups } from './catalog';
export type { HomeBaseBuild, HomeBaseSeason, HomeBaseBlockDefinition, HomeBaseBlockGroup } from './catalog';
export { generateSeasonalHomeBaseTerrain, seasonalHomeBaseChildPositions, subdivideSeasonalHomeBaseTerrain } from './seasonal-terrain';
export { generateHomeBaseTerrain, homeBaseMinY, homeBasePlot, homeBaseSeasonalPlot, homeBaseTerrainLoot,
  homeBaseTerrainReader, homeBaseTreasure, seasonalHomeBaseObjectPosition } from './terrain';
export type { HomeBaseTerrain, HomeBaseTerrainChange, HomeBaseTerrainMaterial } from './terrain';
export type { SeasonalHomeBase, HomeBaseExpeditionPose, HomeBaseExpeditionPoses } from './expedition';
export { homeBaseExpeditionStep } from './expedition';
export const homeBaseCropMs = 5 * 60 * 1000;
export const homeBaseHarvest = { itemId: 'healing-herb', quantity: 2 };
export const homeBaseChestCapacity = 24;
export const homeBaseDropMs = 60 * 1000;
export const homeBaseHitMs = 250;
export const homeBaseFeatures = [
  { id: 'tree-oak-west', kind: 'tree', name: 'Дуб', position: { x: 13, y: 1, z: 16 }, maxHp: 30 },
  { id: 'tree-oak-north', kind: 'tree', name: 'Дуб', position: { x: 16, y: 1, z: 20 }, maxHp: 30 },
  { id: 'stone-east', kind: 'stone', name: 'Каменная порода', position: { x: 20, y: 1, z: 16 }, maxHp: 40 },
  { id: 'stone-south', kind: 'stone', name: 'Каменная порода', position: { x: 16, y: 1, z: 12 }, maxHp: 40 },
  { id: 'water-west', kind: 'water', name: 'Пресная вода', position: { x: 13, y: 1, z: 13 }, maxHp: 0 },
] as const;
type HomeBaseFeature = typeof homeBaseFeatures[number];
const featureBlocks = { tree: 'oak-trunk', stone: 'stone', water: 'water' } as const;

const voxel = z.object({ x: z.number().int(), y: z.number().int(), z: z.number().int() }).strict();
const position = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict();
const target = { position: voxel, player: position };
const held = { ...target, instanceId: z.string().uuid() };
const homeBaseAction = z.discriminatedUnion('type', [
  z.object({ ...target, type: z.literal('place'), kind: z.enum(homeBaseBuildKinds), source: voxel.optional() }).strict(),
  z.object({ ...target, type: z.literal('harvest') }).strict(),
  z.object({ ...held, type: z.literal('hit') }).strict(),
  z.object({ ...target, type: z.literal('open-treasure') }).strict(),
  z.object({ ...held, type: z.literal('fill') }).strict(),
  z.object({ ...held, type: z.literal('drop'), quantity: z.number().int().min(1).max(99999) }).strict(),
  z.object({ ...target, type: z.literal('pickup'), dropId: z.string().uuid() }).strict(),
]);
export const homeBaseCommandSchema = z.object({
  operationId: z.string().uuid(),
  expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  action: homeBaseAction,
  season: homeBaseSeasonSchema.optional(),
}).strict().superRefine(({ season, action }, ctx) => {
  if (action.type !== 'place') return;
  if (season && !action.source) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['action', 'source'], message: 'Выберите грань соседнего блока' });
  }
  if (!season && !classicHomeBaseKinds.some(kind => kind === action.kind)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['action', 'kind'], message: 'Постройка доступна на сезонном участке' });
  }
});

export type HomeBaseAction = z.infer<typeof homeBaseAction>;
export type HomeBaseCommand = z.infer<typeof homeBaseCommandSchema>;
type HomeBaseStructure =
  | { kind: Exclude<HomeBaseBuild, 'herb' | 'chest'>; position: VoxelPosition; hp?: number; salvageDisabled?: boolean }
  | { kind: 'chest'; position: VoxelPosition; inventoryId: string; hp?: number };
type HomeBasePlant = { kind: 'herb'; position: VoxelPosition; readyAt: number };
export type HomeBaseObject = HomeBaseStructure | HomeBasePlant;
export interface HomeBaseFeatureState { id: string; hp: number }
export interface HomeBaseDrop { id: string; itemId: string; quantity: number; position: VoxelPosition; expiresAt: number; ownerCharacterId?: string }
export interface HomeBaseState {
  revision: number;
  objects: HomeBaseObject[];
  features?: HomeBaseFeatureState[];
  drops?: HomeBaseDrop[];
  terrainChanges?: HomeBaseTerrainChange[];
  lastHitAt?: number;
}
export interface HomeBaseView extends Pick<HomeBaseState, 'revision'> {
  objects: (HomeBasePlant | HomeBaseStructure & { hp: number })[];
  features: HomeBaseFeatureState[];
  drops: HomeBaseDrop[];
  terrainChanges: HomeBaseTerrainChange[];
  serverTime: number;
}

const below = (p: VoxelPosition) => ({ ...p, y: p.y - 1 });
const above = (p: VoxelPosition) => ({ ...p, y: p.y + 1 });
const find = (state: HomeBaseState, p: VoxelPosition) => state.objects.find(object => sameVoxel(object.position, p));
const isBuilding = (object: HomeBaseObject | undefined) => object?.kind === 'masonry' || object?.kind === 'planks';

export function homeBaseFeatureHp(state: HomeBaseState, feature: HomeBaseFeature) {
  return state.features?.find(entry => entry.id === feature.id)?.hp ?? (find(state, feature.position) ? 0 : feature.maxHp);
}

export function homeBaseView(state: HomeBaseState, now: number, terrain?: HomeBaseTerrain): HomeBaseView {
  const builds = homeBaseSceneBuilds(terrain);
  return { revision: state.revision, serverTime: now,
    objects: state.objects.map(object => object.kind === 'herb' ? object : {
      ...object, hp: object.hp ?? (builds[object.kind] ?? homeBaseBuilds[object.kind]).maxHp,
    }),
    features: terrain?.season ? [] : homeBaseFeatures.map(feature => ({ id: feature.id, hp: homeBaseFeatureHp(state, feature) })),
    drops: state.drops?.filter(drop => drop.expiresAt > now) ?? [],
    terrainChanges: state.terrainChanges ?? [] };
}

const featureIsPresent = (state: HomeBaseState, feature: HomeBaseFeature) =>
  !find(state, feature.position) && (feature.kind === 'water' || homeBaseFeatureHp(state, feature) > 0);

export function homeBaseFeatureAt(state: HomeBaseState, position: VoxelPosition, terrain?: HomeBaseTerrain) {
  if (!terrain?.season) {
    return homeBaseFeatures.find(feature => sameVoxel(feature.position, position) && featureIsPresent(state, feature));
  }
}

const isLiquid = (material: HomeBaseTerrainMaterial) => material.kind === 'water' || material.liquid === true;
const isSolidMaterial = (material: HomeBaseTerrainMaterial | undefined) => !!material && !material.passable && !isLiquid(material);

function homeBaseSolid(state: HomeBaseState, terrainAt: ReturnType<typeof homeBaseTerrainReader>, terrain: HomeBaseTerrain) {
  const plot = homeBaseTerrainPlot(terrain);
  const solids = new Set(state.objects.filter(object => object.kind !== 'herb').map(object => homeBaseTerrainKey(object.position)));
  if (!terrain.season) {
    for (const feature of homeBaseFeatures) {
      if (feature.kind !== 'water' && featureIsPresent(state, feature)) solids.add(homeBaseTerrainKey(feature.position));
    }
  }
  return (pos: VoxelPosition) => !homeBaseContains(pos, plot) || isSolidMaterial(terrainAt(pos)) || solids.has(homeBaseTerrainKey(pos));
}

export function homeBaseCollision(state: HomeBaseState, terrain: HomeBaseTerrain): WorldSolid {
  return homeBaseSolid(state, homeBaseTerrainReader(terrain, state.terrainChanges), terrain);
}

export function homeBaseCanReach(state: HomeBaseState, terrain: HomeBaseTerrain, player: WorldPosition, target: VoxelPosition) {
  const plot = homeBaseTerrainPlot(terrain);
  const solid = homeBaseCollision(state, terrain);
  return homeBaseContains(player, plot) && homeBaseContains(target, plot) &&
    !worldBodyCollides(player, solid, plot.blockSizeMeters) &&
    worldBlockReachable(player, target, plot.blockSizeMeters) && reachableTarget(player, target, solid, plot.blockSizeMeters);
}

export function homeBaseDropLanding(state: HomeBaseState, start: VoxelPosition, terrain: HomeBaseTerrain) {
  const solid = homeBaseSolid(state, homeBaseTerrainReader(terrain, state.terrainChanges), terrain);
  let position = start;
  while (!solid(below(position))) position = below(position);
  return position;
}

export function hitHomeBaseFeature(feature: HomeBaseFeature, hp: number, tool: WorldTool) {
  const harvest = initialWorldCatalog.blocks.find(block => block.id === featureBlocks[feature.kind])?.harvest;
  if (!harvest) throw new Error('Здесь нет ресурса для добычи');
  const remaining = hitPoints(hp, tool, harvest.allowedToolClassIds);
  return { hp: remaining, loot: remaining === 0 ? harvest.drops : [] };
}

export function hitHomeBaseStructure(object: HomeBaseStructure, tool: WorldTool, terrain?: HomeBaseTerrain) {
  const build = homeBaseSceneBuilds(terrain)[object.kind];
  if (!build) throw new Error('Постройка доступна на сезонном участке');
  const currentHp = object.hp ?? build.maxHp;
  const hp = terrain?.season
    ? seasonalHitPoints(currentHp, tool, build.allowedToolClassIds ?? [])
    : hitPoints(currentHp, tool, [build.preferredToolClassId]);
  const canSalvage = object.kind === 'chest' || !object.salvageDisabled;
  return { hp, loot: hp === 0 && canSalvage ? build.salvage : [] };
}

export function hitHomeBaseTerrain(block: HomeBaseTerrainMaterial & { hp: number }, tool: WorldTool) {
  if (block.allowedToolClassIds) {
    if (!block.maxHp || isLiquid(block)) throw new Error('Здесь нет цели для удара');
    const hp = seasonalHitPoints(block.hp, tool, block.allowedToolClassIds);
    return { hp, loot: hp === 0 ? block.drops ?? [] : [] };
  }
  if (!block.preferredToolClassId || tool.toolClassId !== block.preferredToolClassId) {
    throw new Error('Для раскопок нужна кирка');
  }
  const hp = hitPoints(block.hp, tool, [block.preferredToolClassId]);
  return { hp, loot: hp === 0 ? homeBaseTerrainLoot(block.kind) : [] };
}

function hitPoints(hp: number, tool: WorldTool, preferredTools: readonly string[]) {
  if (tool.toolClassId !== 'axe' && tool.toolClassId !== 'pickaxe') throw new Error('Для удара нужен топор или кирка');
  return applyHit(hp, tool.power / (preferredTools.includes(tool.toolClassId) ? 1 : 5));
}

function seasonalHitPoints(hp: number, tool: WorldTool, allowedTools: readonly string[]) {
  if (!allowedTools.includes(tool.toolClassId)) throw new Error('Для этого блока нужен подходящий инструмент');
  return applyHit(hp, tool.power);
}

function applyHit(hp: number, power: number) {
  return Math.max(0, hp - Math.max(1, Math.floor(power)));
}

export function checkHomeBaseAction(state: HomeBaseState, action: HomeBaseAction, now: number, terrain: HomeBaseTerrain) {
  const { position: p, player } = action;
  const plot = homeBaseTerrainPlot(terrain);
  if (!homeBaseContains(p, plot)) throw new Error('Выберите клетку на участке');
  const terrainAt = homeBaseTerrainReader(terrain, state.terrainChanges);
  const solid = homeBaseSolid(state, terrainAt, terrain);
  const seasonal = !!terrain.season;
  const scale = plot.blockSizeMeters;
  if (!homeBaseContains(player, plot) || worldBodyCollides(player, solid, scale) || !worldBlockReachable(player, p, scale)) {
    throw new Error('Подойдите ближе к выбранной клетке');
  }

  const object = find(state, p);
  const terrainBlock = terrainAt(p);
  const feature = homeBaseFeatureAt(state, p, terrain);
  if (action.type === 'harvest') {
    if (object?.kind !== 'herb') throw new Error('Здесь нет посадки');
    if (seasonal && !reachableTarget(player, p, solid, scale)) throw new Error('Взаимодействию мешает препятствие');
    if (object.readyAt > now) throw new Error('Трава ещё растёт');
    return object;
  }
  if (action.type === 'hit') {
    if (!reachableTarget(player, p, solid, scale)) throw new Error('Взаимодействию мешает препятствие');
    if (object?.kind === 'herb' || (!object && !terrainBlock && (!feature || feature.kind === 'water'))) {
      throw new Error('Здесь нет цели для удара');
    }
    const upper = above(p);
    if (!seasonal && find(state, upper)?.kind === 'chest') throw new Error('Этот блок служит опорой для сундука');
    if (terrainBlock) {
      if (terrainBlock.kind === 'treasure') throw new Error('Откройте тайник');
      if (terrainBlock.kind === 'bedrock') throw new Error('Скальное основание нельзя разрушить');
      if (p.y === plot.spawn.y - 1 && homeBaseEntrance(p, plot, terrain.subdivision)) throw new Error('Вход на базу защищён');
      if (seasonal && (!terrainBlock.maxHp || isLiquid(terrainBlock))) throw new Error('Здесь нет цели для удара');
      if (!seasonal && (find(state, upper)?.kind === 'herb' || homeBaseFeatureAt(state, upper) || terrainAt(upper)?.kind === 'treasure')) {
        throw new Error('Этот блок служит опорой');
      }
    }
    if (state.lastHitAt !== undefined && now - state.lastHitAt < homeBaseHitMs) throw new Error('Дождитесь следующего удара');
    return object;
  }
  if (action.type === 'open-treasure') {
    if (!reachableTarget(player, p, solid, scale)) throw new Error('Взаимодействию мешает препятствие');
    if (terrainBlock?.kind !== 'treasure') throw new Error('Здесь нет закрытого тайника');
    return undefined;
  }
  if (action.type === 'fill') {
    if (!reachableTarget(player, p, solid, scale)) throw new Error('Взаимодействию мешает препятствие');
    if (seasonal ? !terrainBlock || !isLiquid(terrainBlock) : feature?.kind !== 'water') throw new Error('Здесь нет пресной воды');
    return undefined;
  }
  if (action.type === 'drop') {
    if (solid(p) || !sameVoxel(p, worldVoxel(player))) throw new Error('Предмет можно бросить только у своих ног');
    return undefined;
  }
  if (action.type === 'pickup') {
    if (solid(p) || !reachableTarget(player, p, solid, scale) ||
      !state.drops?.some(drop => drop.id === action.dropId && sameVoxel(drop.position, p) && drop.expiresAt > now)) {
      throw new Error('Здесь нет предмета, который можно подобрать');
    }
    return undefined;
  }

  if (object || terrainBlock || feature ||
      state.drops?.some(drop => drop.expiresAt > now && sameVoxel(drop.position, p))) {
    throw new Error('Клетка уже занята');
  }
  if (p.y >= plot.spawn.y - 1 && p.y <= plot.spawn.y + 3 && homeBaseEntrance(p, plot, terrain.subdivision)) {
    throw new Error('Оставьте свободным место входа на базу');
  }
  if (seasonal) {
    checkSeasonalPlacement(action, terrainAt, solid, plot);
    return undefined;
  }
  if (!classicHomeBaseKinds.some(kind => kind === action.kind)) throw new Error('Постройка доступна на сезонном участке');
  if (action.kind === 'herb') {
    if (p.y !== 1 || terrainAt(below(p))?.kind !== 'grass') throw new Error('Траву можно посадить только на дёрн');
  } else {
    if (worldBodyIntersects(player, p, scale)) throw new Error('Отойдите от места строительства');
    const support = (neighbor: VoxelPosition) => {
      const material = terrainAt(neighbor);
      return (material && material.kind !== 'treasure') || isBuilding(find(state, neighbor));
    };
    if (action.kind === 'chest') {
      if (!support(below(p))) throw new Error('Сундуку нужна земля или блок под ним');
    } else if (!voxelNeighbors(p).some(support)) {
      throw new Error('Поставьте блок вплотную к земле или другой постройке');
    }
  }
  return undefined;
}

function checkSeasonalPlacement(
  { kind, source, position, player }: Extract<HomeBaseAction, { type: 'place' }>,
  terrainAt: ReturnType<typeof homeBaseTerrainReader>, solid: WorldSolid, plot: ReturnType<typeof homeBaseTerrainPlot>,
) {
  const scale = plot.blockSizeMeters;
  if (!source || !homeBaseContains(source, plot) || voxelDistance(position, source) !== 1 || !solid(source)) {
    throw new Error('Выберите грань соседнего блока');
  }
  if (!worldBlockReachable(player, source, scale) || !reachableTarget(player, source, solid, scale) || !reachableTarget(player, position, solid, scale)) {
    throw new Error('Взаимодействию мешает препятствие');
  }
  if (worldBodyIntersects(player, position, scale)) throw new Error('Отойдите от места строительства');
  const support = below(position);
  if (kind === 'herb' && terrainAt(support)?.generation?.role !== 'surface') {
    throw new Error('Траву можно посадить только на дёрн');
  }
  if (kind === 'chest' && (!homeBaseContains(support, plot) || !solid(support))) {
    throw new Error('Сундуку нужна земля или блок под ним');
  }
}

function reachableTarget(player: WorldPosition, target: VoxelPosition, solid: WorldSolid, scale: number) {
  return voxelLineOfSight(
    { ...player, y: player.y + worldMovementRules.heightMeters / scale * .9 },
    { x: target.x + .5, y: target.y + .5, z: target.z + .5 }, solid);
}

type HomeBasePalette = NonNullable<WorldView['region']>['palette'];
const ripeHerb: HomeBasePalette[number] = {
  id: 'ripe-herb', name: 'Созревшая трава', color: '#518846', allowedToolClassIds: [], model: 'ripe-herb', passable: true,
};
const classicPalette: HomeBasePalette = [
  ...initialWorldCatalog.blocks.filter(block => ['masonry', 'planks', ...Object.values(featureBlocks)].includes(block.id))
    .map(({ id, name, color, liquid }) => ({ id, name, color, allowedToolClassIds: [], ...(liquid && { liquid, passable: true as const }) })),
  { id: 'chest', name: homeBaseBuilds.chest.name, color: '#936032', allowedToolClassIds: [], model: 'chest' },
  { id: 'herb', name: homeBaseBuilds.herb.name, color: '#468751', allowedToolClassIds: [], model: 'sprout', passable: true },
  ripeHerb,
];

function terrainPalette(terrain: HomeBaseTerrain): HomeBasePalette {
  return terrain.materials.map(material => {
    const { kind, name, color, allowedToolClassIds = [], build, passable } = material;
    const model = material.model ?? (kind === 'treasure' ? 'chest' : undefined);
    return {
      id: build ? kind : 'home-terrain-' + kind, name, color, allowedToolClassIds,
      ...(isLiquid(material) && { liquid: true as const }),
      ...((passable || isLiquid(material)) && { passable: true as const }),
      ...((model === 'chest' || model === 'open-chest' || model === 'sprout' || model === 'ripe-herb') && { model }),
    };
  });
}

export function homeBaseRegion(state: HomeBaseState, now: number, terrain: HomeBaseTerrain):
  NonNullable<WorldView['region']> & { spawn: WorldPosition } {
  const { size, minY, spawn, blockSizeMeters } = homeBaseTerrainPlot(terrain);
  const shift = (p: VoxelPosition) => ({ ...p, y: p.y - minY });
  const blocks = state.objects.map(object => ({
    position: shift(object.position),
    blockId: object.kind === 'herb' && object.readyAt <= now ? 'ripe-herb' : object.kind,
  }));
  if (!terrain.season) {
    for (const feature of homeBaseFeatures) {
      if (featureIsPresent(state, feature)) blocks.push({ position: shift(feature.position), blockId: featureBlocks[feature.kind] });
    }
  }
  const terrainAt = homeBaseTerrainReader(terrain, state.terrainChanges);
  const maxY = terrain.season ? size.y - 1 : 0;
  for (let y = minY; y <= maxY; y++) for (let z = 0; z < size.z; z++) for (let x = 0; x < size.x; x++) {
    const position = { x, y, z };
    const block = terrainAt(position);
    if (block) blocks.push({ position: shift(position), blockId: 'home-terrain-' + block.kind });
  }
  return {
    spawn: shift(spawn), size: { ...size, y: size.y - minY },
    blockSizeMeters, cellId: 'home-base', revision: state.revision, complete: true, blocks,
    palette: [...(terrain.season ? [ripeHerb] : classicPalette), ...terrainPalette(terrain)],
  };
}
