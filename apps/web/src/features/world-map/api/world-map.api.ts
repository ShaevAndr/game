import type { WorldMapEntry, WorldMapView } from '@game/core';
import { request } from '../../../shared/api/http';

export const worldMapApi = {
  get: (mapId: string, signal?: AbortSignal) =>
    request<WorldMapView>(`/world-maps/${encodeURIComponent(mapId)}`, { signal }),
  enter: (mapId: string, locationId: string, operationId: string) =>
    request<WorldMapEntry>(`/world-maps/${encodeURIComponent(mapId)}/locations/${encodeURIComponent(locationId)}/enter`, {
      body: { operationId }, signal: AbortSignal.timeout(15000),
    }),
};
