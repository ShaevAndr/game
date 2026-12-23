import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import { homeBaseCommandSchema, homeBaseSeasonSchema } from '@game/core';
import { z } from 'zod';
import { OwnResources } from '../../../shared/http/account-access';
import { HomeBaseService } from '../application/home-base.service';

const id = z.string().uuid();

@Controller('characters/:id/home-base')
@OwnResources({ kind: 'character', from: 'params', key: 'id' })
export class HomeBaseController {
  constructor(@Inject(HomeBaseService) private readonly base: HomeBaseService) {}

  @Get() get(@Param('id') characterId: string, @Query('season') season?: string) {
    return this.base.get(id.parse(characterId), homeBaseSeasonSchema.optional().parse(season));
  }

  @Get('scene') scene(@Param('id') characterId: string, @Query('season') season?: string) {
    return this.base.scene(id.parse(characterId), homeBaseSeasonSchema.optional().parse(season));
  }

  @Post('actions') execute(@Param('id') characterId: string, @Body() input: unknown) {
    return this.base.execute(id.parse(characterId), homeBaseCommandSchema.parse(input));
  }
}
