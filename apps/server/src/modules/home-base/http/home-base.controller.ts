import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import { generateHomeBaseTerrain, homeBaseBuilds, homeBaseCommandSchema, homeBaseFeatures, homeBasePlot,
  waterFillingRecipe, worldMovementRules } from '@game/core';
import { z } from 'zod';
import { OwnResources } from '../../../shared/http/account-access';
import { HomeBaseService } from '../application/home-base.service';

const id = z.string().uuid();

@Controller('characters/:id/home-base')
@OwnResources({ kind: 'character', from: 'params', key: 'id' })
export class HomeBaseController {
  constructor(@Inject(HomeBaseService) private readonly base: HomeBaseService) {}

  @Get() get(@Param('id') characterId: string) {
    return this.base.get(id.parse(characterId));
  }

  @Get('scene') scene(@Param('id') characterId: string) {
    return {
      plot: homeBasePlot,
      movement: worldMovementRules,
      builds: Object.entries(homeBaseBuilds).map(([kind, build]) => ({ kind, ...build })),
      features: homeBaseFeatures,
      terrain: generateHomeBaseTerrain(id.parse(characterId)),
      waterIngredientItemId: waterFillingRecipe.ingredients[0].itemId,
    };
  }

  @Post('actions') execute(@Param('id') characterId: string, @Body() input: unknown) {
    return this.base.execute(id.parse(characterId), homeBaseCommandSchema.parse(input));
  }
}
