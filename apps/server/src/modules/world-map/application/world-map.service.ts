import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AccountSession, WorldMapEntry, WorldMapView } from '@game/core';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { BattlesService } from '../../battles/application/battles.service';
import { CharactersService } from '../../characters/application/characters.service';
import { PartiesService } from '../../parties/application/parties.service';
import { WorldGatewayService } from '../../world-gateway/application/world-gateway.service';
import { WorldMapRepository } from '../ports/world-map.repository';

@Injectable()
export class WorldMapService {
  constructor(@Inject(WorldMapRepository) private readonly repository: WorldMapRepository,
    @Inject(UnitOfWork) private readonly transactions: UnitOfWork,
    @Inject(CharactersService) private readonly characters: CharactersService,
    @Inject(PartiesService) private readonly parties: PartiesService,
    @Inject(WorldGatewayService) private readonly expeditions: WorldGatewayService,
    @Inject(BattlesService) private readonly battles: BattlesService) {}

  async get(id: string): Promise<WorldMapView> {
    const map = await this.repository.get(id);
    if (!map) throw new NotFoundException('Карта не найдена');
    const locations = await this.repository.locations(id);
    return { ...map, locations: locations.map(({ target, ...location }) => ({ ...location, kind: target.kind })) };
  }

  async enter(session: AccountSession, mapId: string, locationId: string, operationId: string): Promise<WorldMapEntry> {
    const location = await this.repository.location(mapId, locationId);
    if (!location) throw new NotFoundException('Локация на этой карте не найдена');
    if (!session.characterId) throw new BadRequestException('Выберите персонажа');
    const hero = await this.characters.identity(session.characterId);
    if (hero.accountId !== session.account.id) throw new ForbiddenException('Персонаж не принадлежит аккаунту');
    if (hero.level < location.minimumLevel) throw new ForbiddenException(`Требуется уровень ${location.minimumLevel}`);
    const { target } = location;
    if (target.kind === 'map') {
      if (!await this.repository.get(target.key)) throw new NotFoundException('Карта назначения не найдена');
      return { kind: 'map', mapId: target.key };
    }
    if (target.kind === 'base') return { kind: 'base' };
    if (target.kind === 'expedition') {
      const worldId = await this.expeditions.enterDestination(session, operationId, {
        id: location.id, mapId, name: location.name, profile: target.key,
      });
      return { kind: 'expedition', worldId };
    }
    const battleId = await this.transactions.run(async context => {
      const party = await this.parties.worldParty(session, context);
      const participants = party?.members.map(member => member.characterId) ?? [hero.id];
      return this.battles.enterMapBattle({
        id: operationId, heroId: hero.id, participants, name: location.name, minimumLevel: location.minimumLevel,
        canStart: !party || party.leaderPlayerId === session.account.id,
        encounter: { mapId, locationId, kind: target.kind, key: target.key },
        waves: target.kind === 'dungeon' ? target.waves : [target.key],
      }, context);
    });
    return { kind: 'battle', battleId };
  }
}
