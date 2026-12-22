import { Inject, Injectable } from '@nestjs/common';
import { worldMapLocationSchema, type WorldMapLocation } from '@game/core';
import type { Selectable } from 'kysely';
import { Database } from '../../../infrastructure/database/database.service';
import type { Tables } from '../../../infrastructure/database/tables';
import { WorldMapRepository } from '../ports/world-map.repository';

function locationView(row: Selectable<Tables['world_map_locations']>): WorldMapLocation {
  return worldMapLocationSchema.parse({ id: row.id, mapId: row.map_id, name: row.name, description: row.description,
    image: row.image, x: row.x, y: row.y, minimumLevel: row.minimum_level, order: row.display_order, target: row.target });
}

@Injectable()
export class PostgresWorldMapRepository extends WorldMapRepository {
  constructor(@Inject(Database) private readonly database: Database) { super(); }

  async get(id: string) {
    const row = await this.database.session().selectFrom('world_maps').selectAll().where('id', '=', id).executeTakeFirst();
    if (row) return { id: row.id, name: row.name, description: row.description, image: row.image,
      imageWidth: row.image_width, imageHeight: row.image_height };
  }

  async locations(mapId: string) {
    const rows = await this.database.session().selectFrom('world_map_locations').selectAll().where('map_id', '=', mapId)
      .orderBy('display_order').orderBy('id').execute();
    return rows.map(locationView);
  }

  async location(mapId: string, id: string) {
    const row = await this.database.session().selectFrom('world_map_locations').selectAll().where('map_id', '=', mapId).where('id', '=', id).executeTakeFirst();
    return row && locationView(row);
  }
}
