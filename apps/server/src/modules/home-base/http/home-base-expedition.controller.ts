import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { AccountRequest } from '../../../shared/http/account-access';
import { HomeBaseExpeditionService } from '../application/home-base-expedition.service';

@Controller('home-base/expeditions')
export class HomeBaseExpeditionController {
  constructor(@Inject(HomeBaseExpeditionService) private readonly expeditions: HomeBaseExpeditionService) {}

  @Get('current') current(@Req() request: AccountRequest) {
    return this.expeditions.current(request.identity!);
  }

  @Get('saved') saved(@Req() request: AccountRequest) {
    return this.expeditions.saved(request.identity!);
  }

  @Post('enter') enter(@Req() request: AccountRequest, @Body() body: unknown) {
    return this.expeditions.enter(request.identity!, body);
  }

  @Post(':visitId/leave') leave(@Req() request: AccountRequest, @Param('visitId', new ParseUUIDPipe()) visitId: string, @Body() body: unknown) {
    return this.expeditions.leave(request.identity!, visitId, body);
  }

  @Get(':visitId/scene') scene(@Req() request: AccountRequest, @Param('visitId', new ParseUUIDPipe()) visitId: string) {
    return this.expeditions.scene(request.identity!, visitId);
  }

  @Get(':visitId/state') state(@Req() request: AccountRequest, @Param('visitId', new ParseUUIDPipe()) visitId: string) {
    return this.expeditions.state(request.identity!, visitId);
  }

  @Post(':visitId/actions') action(@Req() request: AccountRequest, @Param('visitId', new ParseUUIDPipe()) visitId: string, @Body() body: unknown) {
    return this.expeditions.action(request.identity!, visitId, body);
  }

  @Post(':visitId/position') position(@Req() request: AccountRequest, @Param('visitId', new ParseUUIDPipe()) visitId: string, @Body() body: unknown) {
    return this.expeditions.position(request.identity!, visitId, body);
  }

  @Get(':visitId/chests/:chestId') chest(@Req() request: AccountRequest, @Param('visitId', new ParseUUIDPipe()) visitId: string,
    @Param('chestId', new ParseUUIDPipe()) chestId: string) {
    return this.expeditions.chest(request.identity!, visitId, chestId);
  }

  @Post(':visitId/chests/:chestId') moveChest(@Req() request: AccountRequest, @Param('visitId', new ParseUUIDPipe()) visitId: string,
    @Param('chestId', new ParseUUIDPipe()) chestId: string, @Body() body: unknown) {
    return this.expeditions.moveChest(request.identity!, visitId, chestId, body);
  }
}
