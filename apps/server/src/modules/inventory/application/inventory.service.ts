import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { addEquipmentSamples, equipmentSampleDefinitions, equipmentSampleSignature } from '@game/core';
import { canonicalJson, findWorldRecipe, receiveInventoryItems, resolveWorldTool, validateWorldRecipePermit, waterFillingRecipe, type WorldRecipePermit } from '@game/core';
import { consumeIngredients, type RecipeIngredient } from '@game/core';
import { Content, InventoryCommand, InventoryState, ItemInstance, ItemStack, applyInventoryCommand, availableItemActions, backpackStacks, equipmentBonuses, equipmentAttributeSources, equipmentRequirementBlockers, projectCharacterAttributes, isBattleConsumable } from '@game/core';
import type { Character, InventoryResult, InventoryView } from '@game/core';
import { z } from 'zod';
import { TransactionContext, UnitOfWork } from '../../../shared/application/unit-of-work';
import { CharactersService } from '../../characters/application/characters.service';
import { ContentService } from '../../content/application/content.service';
import { SkillsService } from '../../skills/application/skills.service';
import { BattleParticipationService } from '../../battles/application/battle-participation.service';
import { InventoryRepository } from '../ports/inventory.repository';
import { InventoryReservationsRepository } from '../ports/inventory-reservations.repository';

const equipmentLockedReason = 'Нельзя менять экипировку во время активного боя';
const consumableLockedReason = 'Нельзя перемещать или удалять зелья во время активного боя';

type LocationChestTransfer = { instanceId: string; quantity: number; direction: 'deposit' | 'withdraw' };

@Injectable()
export class InventoryService {
  constructor(
    @Inject(UnitOfWork) private readonly transactions: UnitOfWork,
    @Inject(InventoryRepository) private readonly repository: InventoryRepository,
    @Inject(CharactersService) private readonly characters: CharactersService,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(SkillsService) private readonly skills: SkillsService,
    @Inject(BattleParticipationService) private readonly battles: BattleParticipationService,
    @Inject(InventoryReservationsRepository) private readonly reservations: InventoryReservationsRepository,
  ) {}

  /** Ownership queries used by HTTP access checks without exposing a foreign inventory. */
  async ownerOfItem(id: string) {
    const item = await this.repository.instance(id);
    if (!item) throw new NotFoundException('Предмет не найден');
    return item.ownerId;
  }
  async ownerOfContainer(id: string) {
    const ownerId = await this.repository.inventoryOwner(id);
    if (!ownerId) throw new NotFoundException('Инвентарь не найден');
    return ownerId;
  }

  /** Creates the owner's backpack and starting items in the character creation transaction. */
  async initialize(ownerId: string, content: Content, context: TransactionContext) {
    const character = await this.characters.get(ownerId, content, context, true);
    const samples = equipmentSampleDefinitions(content);
    await this.repository.ensurePrimary(ownerId, character.inventory.filter(stack => !samples.some(item => item.id === stack.itemId)), this.limits(content), context, content.items);
    await this.seedEquipmentSamples(ownerId, context, content);
  }

  /** Local fixtures only; no HTTP route. The owner UUID is a stable grant receipt. */
  async seedEquipmentSamples(ownerId: string, context?: TransactionContext, catalog?: Content) {
    const content = catalog ?? await this.content.get(true);
    const apply = async (transaction: TransactionContext) => {
      const signature = equipmentSampleSignature(ownerId);
      const receipt = await this.repository.claimOperation(ownerId, signature, transaction);
      if (receipt.signature !== signature) throw new ConflictException('ID набора экипировки уже занят другой операцией');
      if (receipt.result) return receipt.result;
      const state = await this.state(ownerId, content, transaction);
      let samples: ReturnType<typeof addEquipmentSamples>;
      try { samples = addEquipmentSamples(state, content, randomUUID, max => randomInt(0, max)); }
      catch (error) { throw new BadRequestException((error as Error).message); }
      await this.commit([samples.state], content, transaction);
      await this.repository.finishOperation(ownerId, samples.result, transaction);
      return samples.result;
    };
    return context ? apply(context) : this.transactions.run(apply);
  }

  async get(ownerId: string) {
    const content = await this.content.get(true);
    return this.transactions.run(async context => {
      const character = await this.characters.get(ownerId, content, context, true);
      await this.repository.ensurePrimary(ownerId, character.inventory, Object.fromEntries(content.items.map(item => [item.id, item.stackLimit])), context, content.items);
      const state = await this.repository.load(ownerId, context);
      const equipmentLocked = await this.battles.isCharacterInActiveBattle(ownerId, context);
      return this.view(state, character, content, equipmentLocked, context);
    });
  }

  async stacks(ownerId: string) {
    const state = await this.get(ownerId);
    return backpackStacks(state).map(stack => ({ ...stack, item: state.definitions.find(item => item.id === stack.itemId) ?? null }));
  }

  async instance(id: string, accountId?: string) {
    const instance = await this.repository.instance(id);
    if (!instance) throw new NotFoundException('Предмет не найден');
    if (accountId) await this.characters.assertOwned(accountId, instance.ownerId);
    const view = await this.get(instance.ownerId);
    const current = view.items.find(item => item.id === id);
    if (!current) throw new ConflictException('Предмет перемещён. Повторите запрос.');
    return { ...current, definition: view.definitions.find(item => item.id === current.itemId) ?? null };
  }

  /** Trusted server rewards/scenarios only. Repeated operation IDs do not mint extra items. */
  receive(ownerId: string, itemId: string, quantity: number, operationId: string, inventoryId?: string | null) {
    return this.execute({ type: 'receive', ownerId, itemId, quantity, inventoryId }, operationId);
  }

  /**
   * Loads one owner's state inside a caller's transaction, locking the character and
   * initializing the primary backpack exactly once. Exported for trusted modules such
   * as crafting; never called by controllers directly.
   */
  async state(ownerId: string, content: Content, context: TransactionContext): Promise<InventoryState> {
    const character = await this.characters.get(ownerId, content, context, true);
    await this.repository.ensurePrimary(ownerId, character.inventory, this.limits(content), context, content.items);
    return this.repository.load(ownerId, context);
  }

  /** Applies a cost to a detached state already loaded under the inventory lock. */
  async spendMaterials(state: InventoryState, ingredients: readonly RecipeIngredient[], content: Content, context: TransactionContext) {
    const reserved = new Set((await this.reservations.forOwner(state.ownerId, context)).map(entry => entry.instanceId));
    try { consumeIngredients(state, ingredients, content.items, { itemIds: [], deletedItemIds: [] }, reserved); }
    catch (error) { throw new BadRequestException((error as Error).message); }
  }

  createContainer(state: InventoryState, name: string, capacity: number, content: Pick<Content, 'items' | 'itemGroups'>) {
    try {
      const { states, result } = applyInventoryCommand([state], { type: 'create-inventory', ownerId: state.ownerId, name, capacity },
        content.items, content.itemGroups, randomUUID);
      return { state: states[0], inventoryId: result.inventoryId! };
    } catch (error) { throw new BadRequestException((error as Error).message); }
  }

  async emptyContainerStatus(ownerId: string, inventoryId: string, content: Content, context: TransactionContext):
    Promise<'empty' | 'not-empty' | 'unavailable'> {
    const state = await this.state(ownerId, content, context);
    if (!state.inventories.some(inventory => inventory.id === inventoryId && !inventory.primary)) {
      return 'unavailable';
    }
    if (state.items.some(item => item.inventoryId === inventoryId)) {
      return 'not-empty';
    }
    return 'empty';
  }

  async removeEmptyContainer(ownerId: string, inventoryId: string, content: Content, context: TransactionContext):
    Promise<'removed' | 'not-empty' | 'unavailable'> {
    const status = await this.emptyContainerStatus(ownerId, inventoryId, content, context);
    if (status !== 'empty') return status;
    return await this.repository.deleteEmptyContainer(ownerId, inventoryId, context) ? 'removed' : 'unavailable';
  }

  /** Shared chests keep their items when leadership changes. The caller locks the location and verifies membership. */
  async createLocationChest(locationId: string, name: string, capacity: number, context: TransactionContext) {
    const { state, inventoryId } = this.createContainer({ ownerId: locationId, inventories: [], items: [] }, name, capacity, { items: [] });
    await this.repository.insertLocationChest(locationId, inventoryId, state, context);
    return inventoryId;
  }

  async locationChestStatus(locationId: string, chestId: string, removeIfEmpty: boolean, context: TransactionContext):
    Promise<'empty' | 'removed' | 'not-empty' | 'unavailable'> {
    const chest = await this.repository.lockLocationChest(locationId, chestId, context);
    if (!chest) return 'unavailable';
    if (chest.items.length) return 'not-empty';
    if (!removeIfEmpty) return 'empty';
    await this.repository.deleteLocationChest(locationId, chestId, context);
    return 'removed';
  }

  async readLocationChest(ownerId: string, locationId: string, chestId: string, content: Content, context: TransactionContext): Promise<InventoryView> {
    const actor = await this.state(ownerId, content, context);
    const chest = await this.requireLocationChest(locationId, chestId, context);
    const character = await this.characters.get(ownerId, content, context, true);
    const equipmentLocked = await this.battles.isCharacterInActiveBattle(ownerId, context);
    const view = await this.view(actor, character, content, equipmentLocked, context);
    const backpack = view.inventories.find(inventory => inventory.primary)!;
    const common = content.itemRanks?.find(rank => rank.order === 1);
    const chestItems = chest.items.map(item => {
      const definition = content.items.find(entry => entry.id === item.itemId);
      const locked = equipmentLocked && !!definition && isBattleConsumable(definition, view.groups);
      const actions = definition ? availableItemActions(item, chest, definition, view.groups)
        .filter(action => action.id === 'inspect' || action.id === 'transfer') : [];
      const quality = item.quality ?? (definition?.equipSlot && common ? { rank: common, affixes: [] } : undefined);
      return { ...item, ...(quality ? { quality } : {}), actions: actions.map(action => locked && action.id === 'transfer'
        ? { ...action, enabled: false, reason: consumableLockedReason } : action) };
    });
    return {
      ...view,
      inventories: [backpack, ...chest.inventories],
      items: [...view.items.filter(item => item.inventoryId === backpack.id), ...chestItems],
    };
  }

  async moveLocationChest(ownerId: string, locationId: string, chestId: string, transfer: LocationChestTransfer,
    content: Content, context: TransactionContext): Promise<InventoryResult> {
    const actor = await this.state(ownerId, content, context);
    const chest = await this.requireLocationChest(locationId, chestId, context);
    const deposit = transfer.direction === 'deposit';
    const item = deposit ? this.backpackItem(actor, transfer.instanceId)
      : chest.items.find(entry => entry.id === transfer.instanceId && entry.inventoryId === chestId);
    if (!item) throw new ConflictException('Предмет перемещён. Повторите действие.');
    await this.checkConsumableMovement(ownerId, item, content, context);
    const targetInventoryId = deposit ? chestId : actor.inventories.find(inventory => inventory.primary)!.id;
    let updated: ReturnType<typeof applyInventoryCommand>;
    try {
      updated = applyInventoryCommand([actor, chest], {
        type: 'transfer', instanceId: transfer.instanceId, quantity: transfer.quantity, targetInventoryId,
      }, content.items, content.itemGroups, randomUUID);
    } catch (error) { throw new BadRequestException((error as Error).message); }
    await this.commit([updated.states[0]], content, context);
    await this.repository.saveLocationChest(locationId, chestId, updated.states[1], context);
    return updated.result;
  }

  private async requireLocationChest(locationId: string, chestId: string, context: TransactionContext) {
    const chest = await this.repository.lockLocationChest(locationId, chestId, context);
    if (!chest) throw new NotFoundException('Сундук недоступен');
    return chest;
  }

  /** Persists states and refreshes the owner character projections in the caller's transaction. */
  async commit(states: InventoryState[], content: Content, context: TransactionContext) {
    for (const state of states) {
      const reserved = await this.reservations.forOwner(state.ownerId, context);
      if (!reserved.length) continue;
      const before = await this.repository.load(state.ownerId, context);
      for (const entry of reserved) {
        const previous = before.items.find(item => item.id === entry.instanceId), next = state.items.find(item => item.id === entry.instanceId);
        if (!previous || !next || canonicalJson(previous) !== canonicalJson(next)) throw new ConflictException('Инструмент используется командой мира');
      }
    }
    await this.repository.save(states, context);
    for (const state of states) {
      await this.characters.update(state.ownerId, content, character => {
        character.inventory = backpackStacks(state);
        character.equipmentBonuses = equipmentBonuses(state, content.items);
        if (content.statDefinitions) {
          const sources = equipmentAttributeSources(state, content.items);
          character.equipmentModifiers = sources.modifiers; character.equipmentScaling = sources.scaling;
          Object.assign(character, projectCharacterAttributes(character, content));
        }
      }, context);
    }
  }

  /** Trusted grants share the caller's transaction and the canonical inventory lock. */
  async receiveInTransaction(ownerId: string, loot: { itemId: string; quantity: number }[], content: Content, context: TransactionContext) {
    const state = await this.state(ownerId, content, context);
    let updated: InventoryState;
    try { updated = receiveInventoryItems(state, loot, content.items, randomUUID); }
    catch (error) { throw new BadRequestException((error as Error).message); }
    await this.commit([updated], content, context);
    return updated;
  }

  async fillBackpackFlask(ownerId: string, instanceId: string, content: Content, context: TransactionContext) {
    const state = await this.state(ownerId, content, context);
    const instance = this.backpackItem(state, instanceId);
    const ingredient = waterFillingRecipe.ingredients[0];
    if (instance.itemId !== ingredient.itemId) throw new BadRequestException('Нужна пустая глиняная фляга');
    let updated: InventoryState;
    try {
      const { states } = applyInventoryCommand([state], { type: 'delete', instanceId, quantity: ingredient.quantity },
        content.items, content.itemGroups, randomUUID);
      updated = receiveInventoryItems(states[0], [waterFillingRecipe.output], content.items, randomUUID);
    } catch (error) { throw new BadRequestException((error as Error).message); }
    await this.commit([updated], content, context);
  }

  /** Ground instances are kept outside the public inventory and restored by the scene transaction. */
  async dropBackpackItem(ownerId: string, instanceId: string, quantity: number, dropId: string, expiresAt: number, content: Content, context: TransactionContext) {
    const state = await this.state(ownerId, content, context);
    const instance = this.backpackItem(state, instanceId);
    await this.checkConsumableMovement(ownerId, instance, content, context);
    let changed: ReturnType<typeof applyInventoryCommand>;
    try {
      changed = applyInventoryCommand([state], { type: 'remove', instanceId, quantity }, content.items, content.itemGroups, randomUUID);
    } catch (error) { throw new BadRequestException((error as Error).message); }
    const detached = changed.states[0];
    const item = detached.items.find(item => item.id === changed.result.itemIds[0])!;
    detached.items = detached.items.filter(entry => entry !== item);
    await this.commit([detached], content, context);
    await this.repository.saveGroundItem(dropId, item, expiresAt, context);
    return { itemId: item.itemId, quantity: item.quantity };
  }

  async pickUpBackpackItem(ownerId: string, dropId: string, now: number, content: Content, context: TransactionContext) {
    const state = await this.state(ownerId, content, context);
    const item = await this.repository.takeGroundItem(ownerId, dropId, now, context);
    if (!item) throw new BadRequestException('Предмет на земле уже недоступен');
    await this.checkConsumableMovement(ownerId, item, content, context);
    const primary = state.inventories.find(inventory => inventory.primary)!;
    let changed: ReturnType<typeof applyInventoryCommand>;
    try {
      changed = applyInventoryCommand([{ ...state, items: [...state.items, item] }],
        { type: 'put', instanceId: item.id, targetInventoryId: primary.id, quantity: item.quantity }, content.items, content.itemGroups, randomUUID);
    } catch (error) { throw new BadRequestException((error as Error).message); }
    await this.commit(changed.states, content, context);
  }

  async clearExpiredGroundItems(ownerId: string, now: number, context: TransactionContext) {
    await this.repository.deleteExpiredGroundItems(ownerId, now, context);
  }

  /** A blocked cargo remains claimable. Only pure planning failures are recoverable;
   * persistence failures must escape and roll back the caller's entire transaction. */
  async tryReceiveCargo(ownerId: string, loot: { itemId: string; quantity: number }[], content: Content, context: TransactionContext) {
    const state = await this.state(ownerId, content, context);
    let updated: InventoryState;
    try { updated = receiveInventoryItems(state, loot, content.items, randomUUID); }
    catch (error) { return { received: false as const, reason: (error as Error).message }; }
    await this.commit([updated], content, context);
    return { received: true as const };
  }

  /** A successful combat command consumes the original bottle in the same transaction. */
  async consumeBattleItem(ownerId: string, stack: ItemStack, content: Content, context: TransactionContext) {
    const state = await this.state(ownerId, content, context);
    const instance = state.items.find(item => item.id === stack.instanceId && item.itemId === stack.itemId);
    const primary = state.inventories.find(inventory => inventory.primary);
    const definition = content.items.find(item => item.id === stack.itemId);
    if (!instance || !primary || instance.inventoryId !== primary.id || instance.equippedSlot || instance.quantity < 1
      || !definition || !isBattleConsumable(definition, content.itemGroups)
      || JSON.stringify(instance.effects ?? []) !== JSON.stringify(stack.effects ?? [])) {
      throw new ConflictException('Зелье из боевого пояса больше недоступно');
    }
    instance.quantity--;
    state.items = state.items.filter(item => item.quantity > 0);
    await this.commit([state], content, context);
  }

  async execute(command: InventoryCommand, operationId: string, accountId?: string) {
    z.string().uuid().parse(operationId);
    const signature = JSON.stringify({ ...Object.fromEntries(Object.entries(command).sort(([left], [right]) => left.localeCompare(right))), ...(accountId ? { actorAccountId: accountId } : {}) });
    const content = await this.content.get(true);
    return this.transactions.run(async context => {
      const receipt = await this.repository.claimOperation(operationId, signature, context);
      if (receipt.signature !== signature) throw new ConflictException('ID операции уже использован с другими параметрами');
      if (receipt.result) return receipt.result;
      const ownerIds = await this.owners(command, context);
      const states: InventoryState[] = [];
      // Every inventory mutation locks character owners first, in the same order as rewards.
      for (const ownerId of [...new Set(ownerIds)].sort()) {
        states.push(await this.state(ownerId, content, context));
        if (accountId) await this.characters.assertOwned(accountId, ownerId, context);
      }
      if ('instanceId' in command && !states.some(state => state.items.some(item => item.id === command.instanceId))) throw new ConflictException('Предмет перемещён. Повторите действие.');
      if ('instanceId' in command) {
        for (const state of states) {
          const affected = state.items.filter(item => item.id === command.instanceId || command.type === 'merge' && item.id === command.targetInstanceId);
          if (affected.some(item => content.items.some(definition => definition.id === item.itemId && isBattleConsumable(definition, content.itemGroups)))
            && await this.battles.isCharacterInActiveBattle(state.ownerId, context)) throw new ConflictException(consumableLockedReason);
        }
      }
      if (command.type === 'equip' || command.type === 'unequip') {
        const owner = states.find(state => state.items.some(item => item.id === command.instanceId))!;
        if (await this.battles.isCharacterInActiveBattle(owner.ownerId, context)) throw new ConflictException(equipmentLockedReason);
      }
      if (command.type === 'equip' && content.statDefinitions) {
        const state = states.find(state => state.items.some(item => item.id === command.instanceId))!;
        const instance = state.items.find(item => item.id === command.instanceId)!;
        const definition = content.items.find(item => item.id === instance.itemId)!;
        const character = await this.characters.get(state.ownerId, content, context, true);
        const blockers = equipmentRequirementBlockers(definition, character.baseAttributes ?? {}, content.statDefinitions);
        if (blockers.length) throw new BadRequestException(blockers.join('; '));
      }
      let changed: ReturnType<typeof applyInventoryCommand>;
      try { changed = applyInventoryCommand(states, command, content.items, content.itemGroups, randomUUID); }
      catch (error) { throw new BadRequestException((error as Error).message); }
      for (const effect of changed.effects) {
        const granted = await this.skills.grant(effect.ownerId, effect.skillId, context);
        if (!granted.granted) throw new BadRequestException('Навык уже известен; свиток не потрачен');
      }
      await this.commit(changed.states, content, context);
      await this.repository.finishOperation(operationId, changed.result, context);
      return changed.result;
    });
  }

  async reserveWorldRecipe(ownerId: string, recipeId: string, worldId: string, content: Content, context: TransactionContext): Promise<WorldRecipePermit> {
    const recipe = findWorldRecipe(recipeId);
    if (!recipe) throw new BadRequestException('Неизвестный рецепт мира');
    const state = await this.state(ownerId, content, context), primary = state.inventories.find(bag => bag.primary);
    const reserved = await this.reservations.forOwner(ownerId, context);
    const materials: WorldRecipePermit['materials'] = [];
    for (const cost of recipe.ingredients) {
      let remaining = cost.quantity;
      for (const item of state.items.filter(item => item.inventoryId === primary?.id && !item.equippedSlot && item.itemId === cost.itemId && !reserved.some(row => row.instanceId === item.id)).sort((a, b) => a.id.localeCompare(b.id))) {
        const quantity = Math.min(remaining, item.quantity);
        if (quantity) materials.push({ instanceId: item.id, itemId: item.itemId, quantity, reservationId: randomUUID() });
        remaining -= quantity; if (!remaining) break;
      }
      if (remaining) throw new BadRequestException('Недостаточно свободных материалов в основном рюкзаке');
    }
    for (const row of materials) if (!await this.reservations.reserve({ instanceId: row.instanceId, ownerId, worldId, operationId: row.reservationId }, context)) throw new ConflictException('Материалы уже используются командой мира');
    return { ownerCharacterId: ownerId, recipeId, materials };
  }
  /** Runs with the journal completion transaction. A lost response keeps every stack reserved. */
  async finishWorldRecipe(permit: WorldRecipePermit, success: boolean, content: Content, context: TransactionContext) {
    validateWorldRecipePermit(permit, permit.recipeId, permit.ownerCharacterId);
    const state = await this.state(permit.ownerCharacterId, content, context);
    const reserved = await this.reservations.forOwner(state.ownerId, context);
    for (const row of permit.materials) {
      if (!reserved.some(entry => entry.instanceId === row.instanceId && entry.operationId === row.reservationId)) throw new ConflictException('Резерв рецепта не найден');
      if (success) {
        const item = state.items.find(item => item.id === row.instanceId && item.itemId === row.itemId);
        if (!item || item.quantity < row.quantity) throw new ConflictException('Материалы рецепта изменились');
        item.quantity -= row.quantity;
      }
      await this.reservations.release(row.reservationId, state.ownerId, context);
    }
    if (success) { state.items = state.items.filter(item => item.quantity > 0); await this.commit([state], content, context); }
  }

  async reserveWorldTool(ownerId: string, instanceId: string, operationId: string, worldId: string, content: Content, context: TransactionContext) {
    const tool = await this.resolveBackpackTool(ownerId, instanceId, content, context);
    if (!await this.reservations.reserve({ instanceId, ownerId, operationId, worldId }, context)) throw new ConflictException('Инструмент уже используется командой мира');
    return tool;
  }

  async backpackTool(ownerId: string, instanceId: string, now: number, content: Content, context: TransactionContext, allowBlade = false) {
    const tool = await this.resolveBackpackTool(ownerId, instanceId, content, context, now, allowBlade);
    if ((await this.reservations.forOwner(ownerId, context)).some(entry => entry.instanceId === instanceId)) {
      throw new ConflictException('Инструмент уже используется командой мира');
    }
    return tool;
  }

  private async resolveBackpackTool(ownerId: string, instanceId: string, content: Content, context: TransactionContext, usedAt?: number, allowBlade = false) {
    const state = await this.state(ownerId, content, context);
    const character = await this.characters.get(ownerId, content, context, true);
    const power = Math.min(1000000, Math.max(1, Math.floor(character.attributes?.effective.strength ?? character.baseAttributes?.strength ?? 10)));
    try { return resolveWorldTool(state, instanceId, content.items, power, usedAt ?? Date.now(), allowBlade); }
    catch (error) { throw new BadRequestException((error as Error).message); }
  }
  async releaseWorldTool(operationId: string, ownerId: string, context: TransactionContext) {
    await this.characters.get(ownerId, undefined, context, true);
    await this.reservations.release(operationId, ownerId, context);
  }

  private limits(content: Content) {
    return Object.fromEntries(content.items.map(item => [item.id, item.stackLimit]));
  }

  private backpackItem(state: InventoryState, id: string) {
    const primary = state.inventories.find(inventory => inventory.primary);
    const item = state.items.find(entry => entry.id === id);
    if (!primary || !item || item.ownerId !== state.ownerId || item.inventoryId !== primary.id || item.equippedSlot) {
      throw new BadRequestException('Предмет должен быть в основном рюкзаке');
    }
    return item;
  }

  private async checkConsumableMovement(ownerId: string, item: ItemInstance, content: Content, context: TransactionContext) {
    const definition = content.items.find(entry => entry.id === item.itemId);
    if (definition && isBattleConsumable(definition, content.itemGroups) && await this.battles.isCharacterInActiveBattle(ownerId, context)) {
      throw new ConflictException(consumableLockedReason);
    }
  }

  private async view(state: InventoryState, character: Character, content: Content, equipmentLocked: boolean,
    context: TransactionContext): Promise<InventoryView> {
    const groups = content.itemGroups ?? [];
    const reserved = await this.reservations.forOwner(state.ownerId, context);
    const common = content.itemRanks?.find(rank => rank.order === 1);
    return {
      ...state, definitions: content.items, groups, statDefinitions: content.statDefinitions,
      items: state.items.map(instance => {
        const definition = content.items.find(item => item.id === instance.itemId);
        const actions = definition ? availableItemActions(instance, state, definition, groups) : [];
        if (reserved.some(entry => entry.instanceId === instance.id)) for (const action of actions) {
          action.enabled = false; action.reason = 'Инструмент используется командой мира';
        }
        if (definition && content.statDefinitions) {
          const blockers = equipmentRequirementBlockers(definition, character.baseAttributes ?? {}, content.statDefinitions);
          const equip = actions.find(action => action.id === 'equip');
          if (equip && blockers.length) { equip.enabled = false; equip.reason = blockers.join('; '); }
        }
        if (definition?.grantedSkillId && character.learnedSkillIds.includes(definition.grantedSkillId)) {
          const read = actions.find(action => action.id === 'read');
          if (read) { read.enabled = false; read.reason = 'Навык уже известен'; }
        }
        if (equipmentLocked) for (const action of actions) {
          if (action.id === 'equip' || action.id === 'unequip') { action.enabled = false; action.reason = equipmentLockedReason; }
          if (definition && isBattleConsumable(definition, groups)) { action.enabled = false; action.reason = consumableLockedReason; }
        }
        const quality = instance.quality ?? (definition?.equipSlot && common ? { rank: common, affixes: [] } : undefined);
        return { ...instance, ...(quality ? { quality } : {}), actions };
      }),
    };
  }

  private async owners(command: InventoryCommand, context: TransactionContext) {
    if (command.type === 'receive' || command.type === 'create-inventory') return [command.ownerId];
    const instance = await this.repository.instance(command.instanceId, context);
    if (!instance) throw new NotFoundException('Предмет не найден');
    const ids = [instance.ownerId];
    if ('targetInventoryId' in command) {
      const owner = await this.repository.inventoryOwner(command.targetInventoryId, context);
      if (!owner) throw new NotFoundException('Инвентарь не найден');
      ids.push(owner);
    }
    if (command.type === 'merge') {
      const target = await this.repository.instance(command.targetInstanceId, context);
      if (!target) throw new NotFoundException('Целевой предмет не найден');
      ids.push(target.ownerId);
    }
    return ids;
  }
}
