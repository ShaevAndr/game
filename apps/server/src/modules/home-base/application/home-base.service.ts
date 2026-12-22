import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import {
  canonicalJson, checkHomeBaseAction, homeBaseBuilds, homeBaseChestCapacity, homeBaseCropMs, homeBaseHarvest,
  type HomeBaseCommand, type HomeBaseObject, type HomeBaseView,
} from '@game/core';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { ContentService } from '../../content/application/content.service';
import { InventoryService } from '../../inventory/application/inventory.service';
import { HomeBaseRepository } from '../ports/home-base.repository';

@Injectable()
export class HomeBaseService {
  constructor(
    @Inject(UnitOfWork) private readonly transactions: UnitOfWork,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(InventoryService) private readonly inventory: InventoryService,
    @Inject(HomeBaseRepository) private readonly repository: HomeBaseRepository,
  ) {}

  async get(characterId: string): Promise<HomeBaseView> {
    const state = await this.repository.get(characterId) ?? { revision: 0, objects: [] };
    return { ...state, serverTime: Date.now() };
  }

  async execute(characterId: string, command: HomeBaseCommand): Promise<HomeBaseView> {
    const { operationId, expectedRevision, action } = command;
    const signature = canonicalJson({ expectedRevision, action });
    const content = await this.content.get(true);
    return this.transactions.run(async context => {
      const state = await this.repository.lock(characterId, context);
      const previous = await this.repository.operation(characterId, operationId, context);
      const now = Date.now();
      if (previous !== undefined) {
        if (previous !== signature) throw new ConflictException('ID операции уже использован с другими параметрами');
        return { ...state, serverTime: now };
      }
      if (state.revision !== expectedRevision) throw new ConflictException('База изменилась. Повторите действие.');

      let object: HomeBaseObject | undefined;
      try { object = checkHomeBaseAction(state, action, now); }
      catch (error) { throw new BadRequestException((error as Error).message); }

      if (action.type === 'place') {
        const { position, kind } = action;
        let backpack = await this.inventory.state(characterId, content, context);
        await this.inventory.spendMaterials(backpack, homeBaseBuilds[kind].ingredients, content, context);
        if (kind === 'chest') {
          const container = this.inventory.createContainer(backpack, homeBaseBuilds.chest.name, homeBaseChestCapacity, content);
          backpack = container.state;
          state.objects.push({ kind, position, inventoryId: container.inventoryId });
        } else if (kind === 'herb') {
          state.objects.push({ kind, position, readyAt: now + homeBaseCropMs });
        } else {
          state.objects.push({ kind, position });
        }
        await this.inventory.commit([backpack], content, context);
      } else {
        const loot = action.type === 'harvest' ? [homeBaseHarvest] : [...homeBaseBuilds[object!.kind].ingredients];
        await this.inventory.receiveInTransaction(characterId, loot, content, context);
        state.objects = state.objects.filter(entry => entry !== object);
      }
      state.revision++;
      await this.repository.save(characterId, state, context);
      await this.repository.record(characterId, operationId, signature, context);
      return { ...state, serverTime: now };
    });
  }
}
