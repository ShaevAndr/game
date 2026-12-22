import { initialWorldCondition, type WorldCondition } from './camp';
import { worldVoxel } from './movement';
import type { GatheringLoot } from '../gathering/types';
import type { VoxelPosition, VoxelWorld, WorldActor, WorldCell, WorldRegion } from './types';
import { insideRegion, isWorldLiquid, voxelIndex, voxelNeighbors, worldBlockAt, worldBlockHealth, worldVoxelSolid } from './voxels';
import type { WorldMember } from './protocol';
import { closedTreasureBlock, openTreasureBlock } from './sites';
import type { WorldSiteKind } from './sites';

export interface WorldExpeditionView extends WorldView {
  healthBps?: number;
  dayClock?: import('./daylight').WorldDayClock;
  encounters?: { id: string; cellId: string; kind: import('./monsters').Species; participantIds: string[]; pendingTrophyCharacterIds: string[]; active: boolean }[];
  partyRevision: number; ownerFence: number; leaderPlayerId: string; members: WorldMember[];
}
export interface CurrentWorldExpedition { worldId: string | null; state: 'active' | 'closing' | null; locationId?: string }

export interface WorldView {
  id: string; revision: number; dayStartedAt?: number; status: VoxelWorld['status']; map: (WorldCell & { treasureOpened?: true })[];
  destination?: VoxelWorld['destination'];
  biomes: { id: string; name: string }[];
  location: Omit<NonNullable<VoxelWorld['location']>, 'monsterClock' | 'conditions'> | null; condition?: WorldCondition; cargo: GatheringLoot[]; xp: number; cargoCapacity: number;
  region: null | {
    cellId: string; revision: number; size: VoxelPosition; blockSizeMeters: number; complete?: true;
    site?: { kind: WorldSiteKind; approach: VoxelPosition };
    blocks: { position: VoxelPosition; blockId: string; hp?: number; maxHp?: number }[];
    palette: { id: string; name: string; color: string; allowedToolClassIds: string[]; liquid?: true;
      passable?: true; model?: 'chest' | 'open-chest' | 'sprout' | 'ripe-herb' }[];
  };
}

/** Only surfaces adjacent to air or water connected to the party are visible. Sealed ore and
 * cavities, generation seeds, loot tables and internal chunk palettes stay private.
 */
export function visibleWorldBlocks(region: WorldRegion, origin: VoxelPosition): { position: VoxelPosition; blockId: string }[] {
  if (worldVoxelSolid(region, origin)) throw new Error('Недопустимая точка обзора');
  const seen = new Uint8Array(region.size.x * region.size.y * region.size.z);
  const queue: VoxelPosition[] = [{ ...origin }];
  const result: { position: VoxelPosition; blockId: string }[] = [];
  const originBlock = worldBlockAt(region, origin);
  if (originBlock !== null) result.push({ position: origin, blockId: originBlock });
  seen[voxelIndex(origin, region.size)] = 1;
  for (let i = 0; i < queue.length; i++) for (const p of voxelNeighbors(queue[i])) {
    if (!insideRegion(region, p)) continue;
    const index = voxelIndex(p, region.size);
    if (seen[index]) continue;
    seen[index] = 1;
    const blockId = worldBlockAt(region, p);
    if (blockId === null || isWorldLiquid(region, blockId)) queue.push(p);
    if (blockId !== null) result.push({ position: p, blockId });
  }
  return result;
}

/** Actor must already be authorized by the application for this current party. */
export function worldView(state: VoxelWorld, actor: WorldActor): WorldView {
  if (actor.partyId !== state.partyId || !actor.playerId || !actor.characterId || !actor.membershipId) throw new Error('Нет доступа к миру группы');
  const gatherer = state.gatherers.find(entry => entry.characterId === actor.characterId);
  if (gatherer && gatherer.playerId !== actor.playerId) throw new Error('Владелец груза не совпадает');
  const snapshot = state.location?.position ? state.regions.find(entry => entry.cellId === state.location!.cellId) : undefined;
  const definitions = new Map(state.catalog.blocks.map(block => [block.id, block]));
  const blocks = snapshot ? visibleWorldBlocks(snapshot, worldVoxel(state.location!.position!)).map(block => {
    const definition = definitions.get(block.blockId)!;
    return definition.harvest ? { ...block, ...worldBlockHealth(snapshot, block.position, definition) } : block;
  }) : [];
  const visibleIds = new Set(blocks.map(block => block.blockId));
  const location = structuredClone(state.location);
  const openedSites = new Set(state.regions.filter(region => region.site?.opened).map(region => region.cellId));
  if (location) {
    delete location.monsterClock;
    delete location.conditions;
    if (location.motion) delete location.motion.simulatedAt;
  }
  return {
    id: state.id, revision: state.revision, dayStartedAt: state.dayStartedAt, status: state.status,
    ...(state.destination ? { destination: { ...state.destination } } : {}),
    map: state.map.map(cell => ({ ...cell, ...(openedSites.has(cell.id) ? { treasureOpened: true } : {}) })),
    biomes: state.catalog.biomes.map(({ id, name }) => ({ id, name })),
    location, ...(snapshot ? { condition: structuredClone(state.location!.conditions?.[actor.characterId] ?? initialWorldCondition()) } : {}),
    cargo: structuredClone(gatherer?.cargo ?? []),
    xp: gatherer?.xp ?? 0, cargoCapacity: state.settings.cargoCapacity,
    region: snapshot ? { cellId: snapshot.cellId, revision: snapshot.revision, size: { ...snapshot.size },
      blockSizeMeters: state.settings.blockSizeMeters, blocks,
      ...(snapshot.site ? { site: { kind: snapshot.site.kind, approach: { ...snapshot.site.approach } } } : {}),
      palette: state.catalog.blocks.filter(block => visibleIds.has(block.id)).map(block => ({
        id: block.id, name: block.name, color: block.color, allowedToolClassIds: [...(block.harvest?.allowedToolClassIds ?? [])],
        ...(isWorldLiquid(snapshot, block.id) ? { liquid: true } : {}),
        ...(block.id === closedTreasureBlock.id ? { model: 'chest' } : block.id === openTreasureBlock.id ? { model: 'open-chest' } : {}),
      })),
    } : null,
  };
}
