import { Body, Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import { enterWorldMapLocationSchema, worldMapIdSchema } from '@game/core';
import type { AccountRequest } from '../../../shared/http/account-access';
import { WorldMapService } from '../application/world-map.service';

@Controller('world-maps')
export class WorldMapController {
  constructor(@Inject(WorldMapService) private readonly maps: WorldMapService) {}

  @Get(':mapId')
  get(@Param('mapId') id: string) {
    return this.maps.get(worldMapIdSchema.parse(id));
  }

  @Post(':mapId/locations/:locationId/enter')
  enter(@Req() request: AccountRequest, @Param('mapId') map: string, @Param('locationId') location: string, @Body() input: unknown) {
    const { operationId } = enterWorldMapLocationSchema.parse(input);
    return this.maps.enter(request.identity!, worldMapIdSchema.parse(map), worldMapIdSchema.parse(location), operationId);
  }
}
