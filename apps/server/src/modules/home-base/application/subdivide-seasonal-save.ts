import {
  homeBaseTerrainReader, seasonalHomeBaseChildPositions, seasonalHomeBaseObjectPosition, subdivideSeasonalHomeBaseTerrain,
} from '@game/core';
import type { SeasonalHomeBase } from '../ports/home-base.repository';

export function subdivideSeasonalSave(saved: SeasonalHomeBase): SeasonalHomeBase {
  const terrain = subdivideSeasonalHomeBaseTerrain(saved.terrain);
  const oldAt = homeBaseTerrainReader(saved.terrain);
  const newAt = homeBaseTerrainReader(terrain);
  return {
    ...saved,
    revision: saved.revision + 1,
    terrain,
    objects: saved.objects.flatMap<SeasonalHomeBase['objects'][number]>(object => {
      if (object.kind === 'chest' || object.kind === 'herb') {
        return [{ ...object, position: seasonalHomeBaseObjectPosition(object.position) }];
      }
      return seasonalHomeBaseChildPositions(object.position).map((position, index) => ({
        ...object, position, ...(index > 0 && { hp: undefined, salvageDisabled: true }),
      }));
    }),
    drops: saved.drops?.map(drop => ({ ...drop, position: seasonalHomeBaseObjectPosition(drop.position) })),
    terrainChanges: saved.terrainChanges?.flatMap(change => {
      const material = oldAt(change.position);
      if (!material) return [];
      const children = seasonalHomeBaseChildPositions(change.position)
        .filter(position => newAt(position)?.kind === material.kind);
      const positions = change.hp === 0 ? children : children.slice(0, 1);
      return positions.map(position => ({ position, hp: change.hp }));
    }),
  };
}
