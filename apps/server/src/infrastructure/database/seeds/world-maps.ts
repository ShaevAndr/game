import type { Kysely } from 'kysely';
import type { WorldMapCatalog } from '@game/core';
import type { Tables } from '../tables';

export async function saveWorldMapCatalog(db: Kysely<Tables>, catalog: WorldMapCatalog) {
  for (const map of catalog.maps) {
    const row = { id: map.id, name: map.name, description: map.description, image: map.image,
      image_width: map.imageWidth, image_height: map.imageHeight };
    await db.insertInto('world_maps').values(row).onConflict(conflict => conflict.column('id').doUpdateSet(row)).execute();
  }
  for (const location of catalog.locations) {
    if (location.target.kind === 'map' && !await db.selectFrom('world_maps').select('id').where('id', '=', location.target.key).executeTakeFirst()) {
      throw new Error(`Карта назначения «${location.target.key}» не найдена`);
    }
    const row = { id: location.id, map_id: location.mapId, name: location.name, description: location.description,
      image: location.image, x: location.x, y: location.y, minimum_level: location.minimumLevel,
      display_order: location.order, target: JSON.stringify(location.target) };
    await db.insertInto('world_map_locations').values(row).onConflict(conflict => conflict.column('id').doUpdateSet(row)).execute();
  }
}
