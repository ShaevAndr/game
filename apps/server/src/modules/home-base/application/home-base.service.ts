import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import {
  canonicalJson, checkHomeBaseAction, generateHomeBaseTerrain, generateSeasonalHomeBaseTerrain, hitHomeBaseFeature, hitHomeBaseStructure, hitHomeBaseTerrain,
  homeBaseChestCapacity, homeBaseCropMs, homeBaseDropLanding,
  homeBaseDropMs, homeBaseFeatureAt, homeBaseFeatureHp, homeBaseFeatures, homeBaseHarvest, homeBasePlot,
  homeBaseSceneBuilds, homeBaseSeasonalPlot, homeBaseTerrainReader, homeBaseTreasure, homeBaseView, sameVoxel,
  waterFillingRecipe, worldMovementRules,
  type Content, type HomeBaseAction, type HomeBaseCommand, type HomeBaseObject, type HomeBaseSeason,
  type HomeBaseState, type HomeBaseTerrain, type HomeBaseView,
} from '@game/core';
import { UnitOfWork, type TransactionContext } from '../../../shared/application/unit-of-work';
import { ContentService } from '../../content/application/content.service';
import { InventoryService } from '../../inventory/application/inventory.service';
import { HomeBaseRepository, type SeasonalHomeBase } from '../ports/home-base.repository';
import { HomeBaseCatalogRepository } from '../ports/home-base-catalog.repository';
import { subdivideSeasonalSave } from './subdivide-seasonal-save';

@Injectable()
export class HomeBaseService {
  constructor(
    @Inject(UnitOfWork) private readonly transactions: UnitOfWork,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(InventoryService) private readonly inventory: InventoryService,
    @Inject(HomeBaseRepository) private readonly repository: HomeBaseRepository,
    @Inject(HomeBaseCatalogRepository) private readonly catalog: HomeBaseCatalogRepository,
  ) {}

  private async loadSeason(characterId: string, season: HomeBaseSeason): Promise<SeasonalHomeBase> {
    const saved = (await this.repository.get(characterId))?.seasons?.[season];
    if (saved?.terrain.subdivision === 2) return saved;
    const initial = saved ? undefined : await this.createSeason(characterId, season);
    return this.transactions.run(async context => {
      const record = await this.repository.lock(characterId, context);
      const seasons = record.seasons ??= {};
      const current = seasons[season];
      if (current?.terrain.subdivision === 2) return current;
      const next = current ? subdivideSeasonalSave(current) : initial!;
      seasons[season] = next;
      await this.repository.save(characterId, record, context);
      return next;
    });
  }

  async createSeason(seedId: string, season: HomeBaseSeason): Promise<SeasonalHomeBase> {
    const { blocks, groups } = await this.catalog.get();
    return {
      revision: 0, objects: [],
      terrain: generateSeasonalHomeBaseTerrain(seedId, season, blocks),
      blockGroups: groups,
    };
  }

  async scene(characterId: string, season?: HomeBaseSeason) {
    const seasonal = season ? await this.loadSeason(characterId, season) : undefined;
    return this.sceneConfig(seasonal?.terrain ?? generateHomeBaseTerrain(characterId), seasonal);
  }

  sceneConfig(terrain: HomeBaseTerrain, seasonal?: SeasonalHomeBase) {
    const season = terrain.season;
    return {
      plot: season ? homeBaseSeasonalPlot : homeBasePlot,
      movement: season ? { ...worldMovementRules, stepMeters: homeBaseSeasonalPlot.blockSizeMeters } : worldMovementRules,
      builds: Object.entries(homeBaseSceneBuilds(terrain)).map(([kind, build]) => ({ kind, ...build })),
      features: season ? [] : homeBaseFeatures,
      terrain,
      ...(seasonal && { season, blockGroups: seasonal.blockGroups }),
      waterIngredientItemId: waterFillingRecipe.ingredients[0].itemId,
    };
  }

  async get(characterId: string, season?: HomeBaseSeason): Promise<HomeBaseView> {
    if (season) {
      const state = await this.loadSeason(characterId, season);
      return homeBaseView(state, Date.now(), state.terrain);
    }
    const state = await this.repository.get(characterId);
    return homeBaseView(state ?? { revision: 0, objects: [] }, Date.now());
  }

  async execute(characterId: string, command: HomeBaseCommand): Promise<HomeBaseView> {
    const { operationId, expectedRevision, action, season } = command;
    const signature = canonicalJson({ expectedRevision, action, ...(season && { season }) });
    const content = await this.content.get(true);
    if (season) await this.loadSeason(characterId, season);
    return this.transactions.run(async context => {
      const record = await this.repository.lock(characterId, context);
      const seasonal = season ? record.seasons![season]! : undefined;
      const state = seasonal ?? record;
      const terrain = seasonal?.terrain ?? generateHomeBaseTerrain(characterId);
      const previous = await this.repository.operation(characterId, operationId, context);
      const now = Date.now();
      if (previous !== undefined) {
        if (previous !== signature) throw new ConflictException('ID операции уже использован с другими параметрами');
        return homeBaseView(state, now, terrain);
      }
      if (state.revision !== expectedRevision) throw new ConflictException('База изменилась. Повторите действие.');
      await this.applyAction(characterId, action, state, terrain, now, content, context);
      await this.repository.save(characterId, record, context);
      await this.repository.record(characterId, operationId, signature, context);
      return homeBaseView(state, now, terrain);
    });
  }

  /** Applies a validated actor command inside the caller's locked location transaction. */
  async applyAction(characterId: string, action: HomeBaseAction, state: HomeBaseState, terrain: HomeBaseTerrain,
    now: number, content: Content, context: TransactionContext, visit?: { locationId: string; lastHitAt?: number }) {
      const builds = homeBaseSceneBuilds(terrain);
      const seasonal = !!terrain.season;
      if (action.type === 'pickup' && visit && !state.drops?.some(drop => drop.id === action.dropId && drop.ownerCharacterId === characterId)) {
        throw new BadRequestException('Предмет на земле уже недоступен');
      }
      let object: HomeBaseObject | undefined;
      try { object = checkHomeBaseAction(visit ? { ...state, lastHitAt: visit.lastHitAt } : state, action, now, terrain); }
      catch (error) { throw new BadRequestException((error as Error).message); }
      state.features ??= homeBaseView(state, now, terrain).features;
      const activeDrops = state.drops?.filter(drop => drop.expiresAt > now) ?? [];
      if (state.drops && activeDrops.length !== state.drops.length) {
        const owners = new Set(state.drops.filter(drop => drop.expiresAt <= now).map(drop => drop.ownerCharacterId ?? characterId));
        for (const ownerId of owners) await this.inventory.clearExpiredGroundItems(ownerId, now, context);
      }
      state.drops = activeDrops;
      const setTerrainHp = (hp: number) => {
        state.terrainChanges = [
          ...(state.terrainChanges ?? []).filter(entry => !sameVoxel(entry.position, action.position)),
          { position: action.position, hp },
        ];
      };
      let openedCell = false;

      if (action.type === 'place') {
        const { position, kind } = action;
        const build = builds[kind];
        if (!build) throw new BadRequestException('Этот чертёж недоступен на участке');
        let backpack = await this.inventory.state(characterId, content, context);
        await this.inventory.spendMaterials(backpack, build.ingredients, content, context);
        if (kind === 'chest') {
          let inventoryId: string;
          if (visit) {
            inventoryId = await this.inventory.createLocationChest(visit.locationId, builds.chest.name, homeBaseChestCapacity, context);
          } else {
            const container = this.inventory.createContainer(backpack, builds.chest.name, homeBaseChestCapacity, content);
            backpack = container.state;
            inventoryId = container.inventoryId;
          }
          state.objects.push({ kind, position, inventoryId, hp: builds.chest.maxHp });
        } else if (kind === 'herb') {
          state.objects.push({ kind, position, readyAt: now + homeBaseCropMs });
        } else {
          state.objects.push({ kind, position, hp: builds[kind]!.maxHp });
        }
        await this.inventory.commit([backpack], content, context);
      } else if (action.type === 'harvest') {
        await this.inventory.receiveInTransaction(characterId, [homeBaseHarvest], content, context);
        state.objects = state.objects.filter(entry => entry !== object);
      } else if (action.type === 'hit') {
        const tool = await this.inventory.backpackTool(characterId, action.instanceId, now, content, context, seasonal);
        const block = homeBaseTerrainReader(terrain, state.terrainChanges)(action.position);
        if (block) {
          let hit: ReturnType<typeof hitHomeBaseTerrain>;
          try { hit = hitHomeBaseTerrain(block, tool); }
          catch (error) { throw new BadRequestException((error as Error).message); }
          if (hit.loot.length) await this.inventory.receiveInTransaction(characterId, hit.loot, content, context);
          setTerrainHp(hit.hp);
          openedCell = hit.hp === 0;
        } else if (object && object.kind !== 'herb') {
          let hit: ReturnType<typeof hitHomeBaseStructure>;
          try { hit = hitHomeBaseStructure(object, tool, terrain); }
          catch (error) { throw new BadRequestException((error as Error).message); }
          if (object.kind === 'chest') {
            const status = visit
              ? await this.inventory.locationChestStatus(visit.locationId, object.inventoryId, hit.hp === 0, context)
              : hit.hp === 0
                ? await this.inventory.removeEmptyContainer(characterId, object.inventoryId, content, context)
                : await this.inventory.emptyContainerStatus(characterId, object.inventoryId, content, context);
            if (status === 'not-empty') throw new BadRequestException('Сначала освободите сундук');
            if (status === 'unavailable') throw new BadRequestException('Сундук недоступен');
          }
          if (hit.hp === 0) {
            await this.inventory.receiveInTransaction(characterId, [...hit.loot], content, context);
            state.objects = state.objects.filter(entry => entry !== object);
            openedCell = true;
          } else {
            object.hp = hit.hp;
          }
        } else {
          const feature = homeBaseFeatureAt(state, action.position)!;
          let hit: ReturnType<typeof hitHomeBaseFeature>;
          try { hit = hitHomeBaseFeature(feature, homeBaseFeatureHp(state, feature), tool); }
          catch (error) { throw new BadRequestException((error as Error).message); }
          const loot = hit.loot.filter(drop => randomInt(10000) < drop.chanceBps);
          if (loot.length) await this.inventory.receiveInTransaction(characterId, loot, content, context);
          state.features = state.features.map(entry => entry.id === feature.id ? { ...entry, hp: hit.hp } : entry);
          openedCell = hit.hp === 0;
        }
        if (!visit) state.lastHitAt = now;
      } else if (action.type === 'open-treasure') {
        const treasure = homeBaseTerrainReader(terrain, state.terrainChanges)(action.position);
        const loot = seasonal ? treasure?.drops ?? [] : homeBaseTreasure;
        if (loot.length) await this.inventory.receiveInTransaction(characterId, loot, content, context);
        setTerrainHp(0);
        openedCell = true;
      } else if (action.type === 'fill') {
        await this.inventory.fillBackpackFlask(characterId, action.instanceId, content, context);
      } else if (action.type === 'drop') {
        const id = randomUUID(), expiresAt = now + homeBaseDropMs;
        const dropped = await this.inventory.dropBackpackItem(characterId, action.instanceId, action.quantity, id, expiresAt, content, context);
        state.drops.push({ id, ...dropped, position: homeBaseDropLanding(state, action.position, terrain), expiresAt,
          ...(visit && { ownerCharacterId: characterId }) });
      } else {
        await this.inventory.pickUpBackpackItem(characterId, action.dropId, now, content, context);
        state.drops = state.drops.filter(drop => drop.id !== action.dropId);
      }
      if (openedCell && state.drops.length) {
        state.drops = state.drops.map(drop => ({ ...drop, position: homeBaseDropLanding(state, drop.position, terrain) }));
      }
      state.revision++;
  }
}
