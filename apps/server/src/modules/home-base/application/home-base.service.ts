import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import {
  canonicalJson, checkHomeBaseAction, hitHomeBaseFeature, homeBaseBuilds, homeBaseChestCapacity, homeBaseCropMs, homeBaseDropLanding,
  homeBaseDropMs, homeBaseFeatureAt, homeBaseFeatureHp, homeBaseHarvest, homeBaseView,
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
    return homeBaseView(state, Date.now());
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
        return homeBaseView(state, now);
      }
      if (state.revision !== expectedRevision) throw new ConflictException('База изменилась. Повторите действие.');

      let object: HomeBaseObject | undefined;
      try { object = checkHomeBaseAction(state, action, now); }
      catch (error) { throw new BadRequestException((error as Error).message); }
      state.features ??= homeBaseView(state, now).features;
      const activeDrops = state.drops?.filter(drop => drop.expiresAt > now) ?? [];
      if (state.drops && activeDrops.length !== state.drops.length) {
        await this.inventory.clearExpiredGroundItems(characterId, now, context);
      }
      state.drops = activeDrops;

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
      } else if (action.type === 'remove' || action.type === 'harvest') {
        const loot = action.type === 'harvest' ? [homeBaseHarvest] : [...homeBaseBuilds[object!.kind].ingredients];
        await this.inventory.receiveInTransaction(characterId, loot, content, context);
        state.objects = state.objects.filter(entry => entry !== object);
      } else if (action.type === 'hit') {
        const feature = homeBaseFeatureAt(state, action.position)!;
        const tool = await this.inventory.backpackTool(characterId, action.instanceId, now, content, context);
        let hit: ReturnType<typeof hitHomeBaseFeature>;
        try { hit = hitHomeBaseFeature(feature, homeBaseFeatureHp(state, feature), tool); }
        catch (error) { throw new BadRequestException((error as Error).message); }
        const loot = hit.loot.filter(drop => randomInt(10000) < drop.chanceBps);
        if (loot.length) await this.inventory.receiveInTransaction(characterId, loot, content, context);
        state.features = state.features.map(entry => entry.id === feature.id ? { ...entry, hp: hit.hp } : entry);
        state.lastHitAt = now;
      } else if (action.type === 'fill') {
        await this.inventory.fillBackpackFlask(characterId, action.instanceId, content, context);
      } else if (action.type === 'drop') {
        const id = randomUUID(), expiresAt = now + homeBaseDropMs;
        const dropped = await this.inventory.dropBackpackItem(characterId, action.instanceId, action.quantity, id, expiresAt, content, context);
        state.drops.push({ id, ...dropped, position: homeBaseDropLanding(state, action.position), expiresAt });
      } else {
        await this.inventory.pickUpBackpackItem(characterId, action.dropId, now, content, context);
        state.drops = state.drops.filter(drop => drop.id !== action.dropId);
      }
      state.revision++;
      await this.repository.save(characterId, state, context);
      await this.repository.record(characterId, operationId, signature, context);
      return homeBaseView(state, now);
    });
  }
}
