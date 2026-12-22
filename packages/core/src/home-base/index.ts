import { z } from 'zod';
import { initialWorldCatalog } from '../world/catalog';
import { voxelLineOfSight, worldBlockReachable, worldBodyCollides, worldBodyIntersects, worldMovementRules, worldVoxel, type WorldSolid } from '../world/movement';
import type { VoxelPosition, WorldPosition, WorldTool } from '../world/types';
import type { WorldView } from '../world/view';
import { insideRegion, sameVoxel, voxelNeighbors } from '../world/voxels';

export const homeBasePlot = {
  size: { x: 32, y: 18, z: 32 },
  spawn: { x: 16.5, y: 1, z: 16.5 },
  blockSizeMeters: .5,
};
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

export const homeBaseBuilds = {
  masonry: { name: 'Каменный блок', ingredients: [{ itemId: 'flint', quantity: 1 }] },
  planks: { name: 'Деревянный блок', ingredients: [{ itemId: 'oak-wood', quantity: 1 }] },
  chest: { name: 'Деревянный сундук', ingredients: [{ itemId: 'oak-wood', quantity: 4 }, { itemId: 'tree-resin', quantity: 1 }] },
  herb: { name: 'Лекарственная трава', ingredients: [{ itemId: 'healing-herb', quantity: 1 }] },
} as const;

const voxel = z.object({ x: z.number().int(), y: z.number().int(), z: z.number().int() }).strict();
const position = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict();
const target = { position: voxel, player: position };
const held = { ...target, instanceId: z.string().uuid() };
const homeBaseAction = z.discriminatedUnion('type', [
  z.object({ ...target, type: z.literal('place'), kind: z.enum(['masonry', 'planks', 'chest', 'herb']) }).strict(),
  z.object({ ...target, type: z.literal('remove') }).strict(),
  z.object({ ...target, type: z.literal('harvest') }).strict(),
  z.object({ ...held, type: z.literal('hit') }).strict(),
  z.object({ ...held, type: z.literal('fill') }).strict(),
  z.object({ ...held, type: z.literal('drop'), quantity: z.number().int().min(1).max(99999) }).strict(),
  z.object({ ...target, type: z.literal('pickup'), dropId: z.string().uuid() }).strict(),
]);
export const homeBaseCommandSchema = z.object({
  operationId: z.string().uuid(),
  expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  action: homeBaseAction,
}).strict();

export type HomeBaseBuild = keyof typeof homeBaseBuilds;
export type HomeBaseAction = z.infer<typeof homeBaseAction>;
export type HomeBaseCommand = z.infer<typeof homeBaseCommandSchema>;
export type HomeBaseObject =
  | { kind: 'masonry' | 'planks'; position: VoxelPosition }
  | { kind: 'chest'; position: VoxelPosition; inventoryId: string }
  | { kind: 'herb'; position: VoxelPosition; readyAt: number };
export interface HomeBaseFeatureState { id: string; hp: number }
export interface HomeBaseDrop { id: string; itemId: string; quantity: number; position: VoxelPosition; expiresAt: number }
export interface HomeBaseState {
  revision: number;
  objects: HomeBaseObject[];
  features?: HomeBaseFeatureState[];
  drops?: HomeBaseDrop[];
  lastHitAt?: number;
}
export interface HomeBaseView extends Pick<HomeBaseState, 'revision' | 'objects'> {
  features: HomeBaseFeatureState[];
  drops: HomeBaseDrop[];
  serverTime: number;
}

const baseSize = homeBasePlot.size;
const scale = homeBasePlot.blockSizeMeters;
const key = ({ x, y, z }: VoxelPosition) => `${x}:${y}:${z}`;
const below = (p: VoxelPosition) => ({ ...p, y: p.y - 1 });
const above = (p: VoxelPosition) => ({ ...p, y: p.y + 1 });
const find = (state: HomeBaseState, p: VoxelPosition) => state.objects.find(object => sameVoxel(object.position, p));
const isBuilding = (object: HomeBaseObject | undefined) => object?.kind === 'masonry' || object?.kind === 'planks';

export function homeBaseFeatureHp(state: HomeBaseState, feature: HomeBaseFeature) {
  return state.features?.find(entry => entry.id === feature.id)?.hp ?? (find(state, feature.position) ? 0 : feature.maxHp);
}

export function homeBaseView(state: HomeBaseState, now: number): HomeBaseView {
  return { revision: state.revision, objects: state.objects, serverTime: now,
    features: homeBaseFeatures.map(feature => ({ id: feature.id, hp: homeBaseFeatureHp(state, feature) })),
    drops: state.drops?.filter(drop => drop.expiresAt > now) ?? [] };
}

const featureIsPresent = (state: HomeBaseState, feature: HomeBaseFeature) =>
  !find(state, feature.position) && (feature.kind === 'water' || homeBaseFeatureHp(state, feature) > 0);

export function homeBaseFeatureAt(state: HomeBaseState, position: VoxelPosition) {
  return homeBaseFeatures.find(feature => sameVoxel(feature.position, position) && featureIsPresent(state, feature));
}

function homeBaseSolid(state: HomeBaseState) {
  const solids = new Set(state.objects.filter(object => object.kind !== 'herb').map(object => key(object.position)));
  for (const feature of homeBaseFeatures) {
    if (feature.kind !== 'water' && featureIsPresent(state, feature)) solids.add(key(feature.position));
  }
  return (pos: VoxelPosition) => !insideRegion(homeBasePlot, pos) || pos.y === 0 || solids.has(key(pos));
}

export function homeBaseDropLanding(state: HomeBaseState, start: VoxelPosition) {
  const solid = homeBaseSolid(state);
  let position = start;
  while (!solid(below(position))) position = below(position);
  return position;
}

export function hitHomeBaseFeature(feature: HomeBaseFeature, hp: number, tool: WorldTool) {
  const harvest = initialWorldCatalog.blocks.find(block => block.id === featureBlocks[feature.kind])?.harvest;
  if (!harvest || (tool.toolClassId !== 'axe' && tool.toolClassId !== 'pickaxe')) throw new Error('Для добычи нужен топор или кирка');
  const damage = Math.max(1, Math.floor(tool.power / (harvest.allowedToolClassIds.includes(tool.toolClassId) ? 1 : 5)));
  return { hp: Math.max(0, hp - damage), loot: hp <= damage ? harvest.drops : [] };
}

export function checkHomeBaseAction(state: HomeBaseState, action: HomeBaseAction, now: number) {
  const { position: p, player } = action;
  if (!insideRegion(homeBasePlot, p) || p.y === 0) throw new Error('Выберите клетку над землёй на участке');
  const solid = homeBaseSolid(state);
  const inside = (pos: WorldPosition) => pos.x >= 0 && pos.y >= 0 && pos.z >= 0 && pos.x < baseSize.x && pos.y < baseSize.y && pos.z < baseSize.z;
  if (!inside(player) || worldBodyCollides(player, solid, scale) || !worldBlockReachable(player, p, scale)) {
    throw new Error('Подойдите ближе к выбранной клетке');
  }

  const object = find(state, p);
  if (action.type === 'remove') {
    if (!object || !isBuilding(object)) throw new Error('Здесь нет блока для разбора');
    if (find(state, above(p))?.kind === 'chest') throw new Error('Этот блок служит опорой для сундука');
    return object;
  }
  if (action.type === 'harvest') {
    if (object?.kind !== 'herb') throw new Error('Здесь нет посадки');
    if (object.readyAt > now) throw new Error('Трава ещё растёт');
    return object;
  }
  if (action.type === 'hit' || action.type === 'fill') {
    if (!reachableFeature(player, p, solid)) throw new Error('Взаимодействию мешает препятствие');
    const feature = homeBaseFeatureAt(state, p);
    if (action.type === 'fill' && feature?.kind !== 'water') throw new Error('Здесь нет пресной воды');
    if (action.type === 'hit') {
      if (!feature || feature.kind === 'water') throw new Error('Здесь нет дерева или камня для добычи');
      if (state.lastHitAt !== undefined && now - state.lastHitAt < homeBaseHitMs) throw new Error('Дождитесь следующего удара');
    }
    return undefined;
  }
  if (action.type === 'drop') {
    if (solid(p) || !sameVoxel(p, worldVoxel(player))) throw new Error('Предмет можно бросить только у своих ног');
    return undefined;
  }
  if (action.type === 'pickup') {
    if (solid(p) || !reachableFeature(player, p, solid) ||
      !state.drops?.some(drop => drop.id === action.dropId && sameVoxel(drop.position, p) && drop.expiresAt > now)) {
      throw new Error('Здесь нет предмета, который можно подобрать');
    }
    return undefined;
  }

  if (object || homeBaseFeatureAt(state, p) || state.drops?.some(drop => drop.expiresAt > now && sameVoxel(drop.position, p))) {
    throw new Error('Клетка уже занята');
  }
  if (p.y <= 4 && Math.abs(p.x + .5 - homeBasePlot.spawn.x) <= 1 && Math.abs(p.z + .5 - homeBasePlot.spawn.z) <= 1) {
    throw new Error('Оставьте свободным место входа на базу');
  }
  if (action.kind === 'herb') {
    if (p.y !== 1) throw new Error('Траву можно посадить только на землю');
  } else {
    if (worldBodyIntersects(player, p, scale)) throw new Error('Отойдите от места строительства');
    if (action.kind === 'chest') {
      if (p.y !== 1 && !isBuilding(find(state, below(p)))) throw new Error('Сундуку нужна земля или блок под ним');
    } else if (!voxelNeighbors(p).some(neighbor => insideRegion(homeBasePlot, neighbor) && (neighbor.y === 0 || isBuilding(find(state, neighbor))))) {
      throw new Error('Поставьте блок вплотную к земле или другой постройке');
    }
  }
  return undefined;
}

function reachableFeature(player: WorldPosition, target: VoxelPosition, solid: WorldSolid) {
  return voxelLineOfSight(
    { ...player, y: player.y + worldMovementRules.heightMeters / scale * .9 },
    { x: target.x + .5, y: target.y + .5, z: target.z + .5 }, solid);
}

const terrain = Array.from({ length: baseSize.x * baseSize.z }, (_, index) => ({
  position: { x: index % baseSize.x, y: 0, z: Math.floor(index / baseSize.x) },
  blockId: 'grass',
}));
const palette: NonNullable<WorldView['region']>['palette'] = [
  ...initialWorldCatalog.blocks.filter(block => ['grass', 'masonry', 'planks', ...Object.values(featureBlocks)].includes(block.id))
    .map(({ id, name, color, liquid }) => ({ id, name, color, allowedToolClassIds: [], ...(liquid && { liquid, passable: true as const }) })),
  { id: 'chest', name: homeBaseBuilds.chest.name, color: '#936032', allowedToolClassIds: [], model: 'chest' },
  { id: 'herb', name: homeBaseBuilds.herb.name, color: '#468751', allowedToolClassIds: [], model: 'sprout', passable: true },
  { id: 'ripe-herb', name: 'Созревшая трава', color: '#518846', allowedToolClassIds: [], model: 'ripe-herb', passable: true },
];

export function homeBaseRegion(state: HomeBaseState, now: number): NonNullable<WorldView['region']> {
  const blocks = state.objects.map(object => ({
    position: object.position,
    blockId: object.kind === 'herb' && object.readyAt <= now ? 'ripe-herb' : object.kind,
  }));
  for (const feature of homeBaseFeatures) {
    if (featureIsPresent(state, feature)) blocks.push({ position: feature.position, blockId: featureBlocks[feature.kind] });
  }
  return {
    ...homeBasePlot, cellId: 'home-base', revision: state.revision, complete: true, palette,
    blocks: [...terrain, ...blocks],
  };
}
