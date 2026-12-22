import type { WorldMap, WorldMapLocation } from '@game/core';

export abstract class WorldMapRepository {
  abstract get(id: string): Promise<WorldMap | undefined>;
  abstract locations(mapId: string): Promise<WorldMapLocation[]>;
  abstract location(mapId: string, id: string): Promise<WorldMapLocation | undefined>;
}
