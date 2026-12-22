import { z } from 'zod';
import { initialWorldCatalog } from '../world/catalog';
import { worldBlockReachable, worldBodyCollides, worldBodyIntersects } from '../world/movement';
import type { VoxelPosition, WorldPosition } from '../world/types';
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
export const homeBaseBuilds = {
  masonry: { name: 'Каменный блок', ingredients: [{ itemId: 'flint', quantity: 1 }] },
  planks: { name: 'Деревянный блок', ingredients: [{ itemId: 'oak-wood', quantity: 1 }] },
  chest: { name: 'Деревянный сундук', ingredients: [{ itemId: 'oak-wood', quantity: 4 }, { itemId: 'tree-resin', quantity: 1 }] },
  herb: { name: 'Лекарственная трава', ingredients: [{ itemId: 'healing-herb', quantity: 1 }] },
} as const;

const voxel = z.object({ x: z.number().int(), y: z.number().int(), z: z.number().int() }).strict();
const position = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict();
const target = { position: voxel, player: position };
const homeBaseAction = z.discriminatedUnion('type', [
  z.object({ ...target, type: z.literal('place'), kind: z.enum(['masonry', 'planks', 'chest', 'herb']) }).strict(),
  z.object({ ...target, type: z.literal('remove') }).strict(),
  z.object({ ...target, type: z.literal('harvest') }).strict(),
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
export interface HomeBaseState { revision: number; objects: HomeBaseObject[] }
export interface HomeBaseView extends HomeBaseState { serverTime: number }

const baseSize = homeBasePlot.size;
const scale = homeBasePlot.blockSizeMeters;
const key = ({ x, y, z }: VoxelPosition) => `${x}:${y}:${z}`;
const below = (p: VoxelPosition) => ({ ...p, y: p.y - 1 });
const above = (p: VoxelPosition) => ({ ...p, y: p.y + 1 });
const find = (state: HomeBaseState, p: VoxelPosition) => state.objects.find(object => sameVoxel(object.position, p));
const isBuilding = (object: HomeBaseObject | undefined) => object?.kind === 'masonry' || object?.kind === 'planks';

export function checkHomeBaseAction(state: HomeBaseState, action: HomeBaseAction, now: number) {
  const { position: p, player } = action;
  if (!insideRegion(homeBasePlot, p) || p.y === 0) throw new Error('Выберите клетку над землёй на участке');
  const solids = new Set(state.objects.filter(object => object.kind !== 'herb').map(object => key(object.position)));
  const solid = (pos: VoxelPosition) => !insideRegion(homeBasePlot, pos) || pos.y === 0 || solids.has(key(pos));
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

  if (object) throw new Error('Клетка уже занята');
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

const terrain = Array.from({ length: baseSize.x * baseSize.z }, (_, index) => ({
  position: { x: index % baseSize.x, y: 0, z: Math.floor(index / baseSize.x) },
  blockId: 'grass',
}));
const palette: NonNullable<WorldView['region']>['palette'] = [
  ...initialWorldCatalog.blocks.filter(block => ['grass', 'masonry', 'planks'].includes(block.id))
    .map(({ id, name, color }) => ({ id, name, color, allowedToolClassIds: [] })),
  { id: 'chest', name: homeBaseBuilds.chest.name, color: '#936032', allowedToolClassIds: [], model: 'chest' },
  { id: 'herb', name: homeBaseBuilds.herb.name, color: '#468751', allowedToolClassIds: [], model: 'sprout', passable: true },
  { id: 'ripe-herb', name: 'Созревшая трава', color: '#518846', allowedToolClassIds: [], model: 'ripe-herb', passable: true },
];

export function homeBaseRegion(state: HomeBaseState, now: number): NonNullable<WorldView['region']> {
  const blocks = state.objects.map(object => ({
    position: object.position,
    blockId: object.kind === 'herb' && object.readyAt <= now ? 'ripe-herb' : object.kind,
  }));
  return {
    ...homeBasePlot, cellId: 'home-base', revision: state.revision, complete: true, palette,
    blocks: [...terrain, ...blocks],
  };
}
