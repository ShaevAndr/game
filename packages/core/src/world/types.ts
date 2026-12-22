import type { GatheringLoot, ResourceType } from '../gathering/types';
import type { WorldSiteKind } from './sites';

export interface VoxelPosition { x: number; y: number; z: number }
export interface WorldPosition { x: number; y: number; z: number }
export interface WorldInputFrame { sequence: number; x: number; z: number; jump: boolean }
export interface WorldMotion { velocity: WorldPosition; grounded: boolean; sequence: number; simulatedAt?: number }
export interface WorldSettings {
  mapWidth: number; mapDepth: number;
  regionSize: VoxelPosition; chunkSize: VoxelPosition;
  blockSizeMeters: number; minGroundHeight: number; maxGroundHeight: number;
  treeChanceBps: number; cargoCapacity: number;
}
export interface WorldDrop extends GatheringLoot { chanceBps: number }
export interface WorldBlockDefinition {
  id: string; name: string; color: string; maxHp?: number; liquid?: true;
  harvest?: {
    resourceId: string; resourceType: ResourceType; level: number;
    allowedToolClassIds: string[]; drops: WorldDrop[];
  };
}
export interface WorldBiome {
  id: string; name: string; weight: number;
  surfaceBlockId: string; soilBlockId: string; stoneBlockId: string;
  trees: { trunkBlockId: string; crownBlockId: string; height: number }[];
  veins: { blockId: string; minDepth: number; maxDepth: number; chanceBps: number }[];
  relief?: {
    waterBlockId: string; sandBlockId: string; clayBlockId: string;
    graniteBlockId: string; snowBlockId: string; screeBlockId: string;
  };
}
export interface WorldCatalog {
  toolClasses: { id: string; name: string }[];
  foundationBlockId: string; blocks: WorldBlockDefinition[]; biomes: WorldBiome[];
}
export interface WorldCell { id: string; x: number; z: number; biomeId: string; site?: WorldSiteKind }
export interface WorldSite { kind: WorldSiteKind; approach: VoxelPosition; chest: VoxelPosition; opened: boolean }
export interface VoxelChunk {
  position: VoxelPosition; size: VoxelPosition;
  /** Palette index 0 is air. Never send this internal palette to the browser. */
  palette: (string | null)[]; blocks: number[];
}
export interface WorldRegion {
  cellId: string; seed: number; revision: number;
  size: VoxelPosition; chunkSize: VoxelPosition; spawn: VoxelPosition; chunks: VoxelChunk[];
  monsters?: import('./monsters').WorldMonster[];
  golemGuardPost?: WorldPosition;
  site?: WorldSite;
  liquidBlockIds?: string[];
  blockHealth?: Record<string, { hp: number; maxHp: number }>;
  lastHitAt?: Record<string, number>;
}
/** Prepared by the application after checking current membership. Never a client claim. */
export interface WorldActor {
  playerId: string; characterId: string; partyId: string; membershipId: string; isLeader: boolean;
}
/** The application must verify/reserve this concrete inventory instance for the command. */
export interface WorldTool {
  instanceId: string; ownerCharacterId: string; toolClassId: string; power: number; usedAt: number;
}
export interface WorldRecipePermit {
  ownerCharacterId: string; recipeId: string;
  materials: { instanceId: string; reservationId: string; itemId: string; quantity: number }[];
}
export interface WorldGatherer {
  playerId: string; characterId: string; xp: number; cargo: GatheringLoot[];
}
/** Internal aggregate; storage, membership authorization and command receipts are application concerns. */
export interface VoxelWorld {
  id: string; partyId: string; generatorRevision: 1; seed: number; rngState: number;
  dayStartedAt?: number;
  destination?: import('../world-map').ExpeditionDestination;
  revision: number; status: 'active' | 'closed'; catalog: WorldCatalog; settings: WorldSettings;
  map: WorldCell[]; regions: WorldRegion[];
  location: { cellId: string; position: WorldPosition | null; monsters?: import('./monsters').WorldMonster[]; motion?: WorldMotion;
    conditions?: Record<string, import('./camp').WorldCondition>;
    monsterClock?: { at: number; step: number } } | null;
  gatherers: WorldGatherer[];
}
export interface WorldCargoManifest {
  id: string; worldId: string; playerId: string; characterId: string; cargo: GatheringLoot[];
}
/** Internal result for the application's atomic commit; rolls must not go to the browser. */
export interface WorldOutcome {
  type: 'travel' | 'enter' | 'leave' | 'move' | 'idle' | 'harvest' | 'build' | 'fill' | 'camp' | 'supply' | 'rest' | 'open-treasure' | 'collect' | 'close';
  hit?: { damage: number; hp: number; maxHp: number; destroyed: boolean };
  success: boolean; loot: GatheringLoot[]; xpGained: number; rolls: number[];
  manifests: WorldCargoManifest[];
}
