import { emptyInventoryReservations } from './helpers/empty-inventory-reservations';
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Character, InventoryResult, InventoryState, createCharacter, seedContent } from '@game/core';
import { CharactersService } from '../src/modules/characters/application/characters.service';
import { CharactersRepository } from '../src/modules/characters/ports/characters.repository';
import { ContentService } from '../src/modules/content/application/content.service';
import { BattleParticipationService } from '../src/modules/battles/application/battle-participation.service';
import { InventoryService } from '../src/modules/inventory/application/inventory.service';
import { InventoryRepository } from '../src/modules/inventory/ports/inventory.repository';
import { SkillsService } from '../src/modules/skills/application/skills.service';
import { SkillsCatalogService } from '../src/modules/skills/application/skills-catalog.service';
import { TransactionContext, UnitOfWork } from '../src/shared/application/unit-of-work';

function fixture() {
  type State = {
    characters: Record<string, Character>; inventories: Record<string, InventoryState>;
    chests: Record<string, InventoryState>;
    receipts: Record<string, { signature: string; result: InventoryResult | null }>;
    activeCharacters: string[];
  };
  let state: State = { characters: {}, inventories: {}, chests: {}, receipts: {}, activeCharacters: [] };
  let failSave = false;
  let failChestSave = false;
  const drafts = new Map<TransactionContext, State>();
  const draft = (context: TransactionContext) => {
    const value = drafts.get(context);
    assert.ok(value, 'Inventory and character writes must share a transaction');
    return value;
  };
  const transactions: UnitOfWork = {
    async run<T>(work: (context: TransactionContext) => Promise<T>) {
      const context = { id: Symbol('transaction') };
      const value = structuredClone(state);
      drafts.set(context, value);
      try { const result = await work(context); state = value; return result; }
      finally { drafts.delete(context); }
    },
  };
  const content = { get: async () => structuredClone(seedContent) } as ContentService;
  const characters = new CharactersService({
    async find(id: string, context: TransactionContext, lock: boolean) {
      assert.equal(lock, true);
      return structuredClone(draft(context).characters[id]);
    },
    async save(character: Character, context: TransactionContext) { draft(context).characters[character.id] = structuredClone(character); },
  } as unknown as CharactersRepository, content);
  const skills = new SkillsService(transactions, characters, content, {} as SkillsCatalogService);
  const inventory = new InventoryService(transactions, {
    async ensurePrimary(ownerId, _initial, _limits, context) { assert.ok(draft(context).inventories[ownerId]); },
    // Detached snapshots reproduce the repository contract: mutating a loaded object is not a save.
    async load(ownerId, context) { return structuredClone(draft(context).inventories[ownerId]); },
    async instance(id, context) {
      assert.ok(context);
      return structuredClone(Object.values(draft(context).inventories).flatMap(value => value.items).find(item => item.id === id));
    },
    async inventoryOwner(id, context) {
      assert.ok(context);
      return Object.values(draft(context).inventories).find(value => value.inventories.some(inventory => inventory.id === id))?.ownerId;
    },
    async save(inventories, context) {
      for (const value of inventories) draft(context).inventories[value.ownerId] = structuredClone(value);
      if (failSave) throw new Error('inventory persistence failed');
    },
    async deleteEmptyContainer() { assert.fail('Unexpected container removal'); },
    async saveGroundItem() { assert.fail('Unexpected ground item write'); },
    async takeGroundItem() { assert.fail('Unexpected ground item pickup'); },
    async deleteExpiredGroundItems() { assert.fail('Unexpected ground item expiry'); },
    async insertLocationChest(locationId, chestId, value, context) {
      assert.equal(value.ownerId, locationId);
      draft(context).chests[chestId] = structuredClone(value);
    },
    async lockLocationChest(locationId, chestId, context) {
      const chest = draft(context).chests[chestId];
      return chest?.ownerId === locationId ? structuredClone(chest) : undefined;
    },
    async saveLocationChest(locationId, chestId, value, context) {
      assert.equal(draft(context).chests[chestId].ownerId, locationId);
      draft(context).chests[chestId] = structuredClone(value);
      if (failChestSave) throw new Error('chest persistence failed');
    },
    async deleteLocationChest(locationId, chestId, context) {
      assert.equal(draft(context).chests[chestId].ownerId, locationId);
      delete draft(context).chests[chestId];
    },
    async claimOperation(id, signature, context) {
      return draft(context).receipts[id] ??= { signature, result: null };
    },
    async finishOperation(id, result, context) { draft(context).receipts[id].result = structuredClone(result); },
  }, characters, content, skills, {
    isCharacterInActiveBattle: async (ownerId: string, context: TransactionContext) => draft(context).activeCharacters.includes(ownerId),
  } as unknown as BattleParticipationService, emptyInventoryReservations);
  const seed = (name: string) => {
    const hero = createCharacter(randomUUID(), name, seedContent);
    state.characters[hero.id] = hero;
    state.inventories[hero.id] = {
      ownerId: hero.id, inventories: [{ id: hero.id, ownerId: hero.id, name: 'Рюкзак', capacity: 50, primary: true }],
      items: hero.inventory.map(stack => ({ ...stack, id: randomUUID(), ownerId: hero.id, inventoryId: hero.id, equippedSlot: null })),
    };
    return hero;
  };
  return {
    inventory, seed, transactions, state: () => state,
    failSave: (value: boolean) => { failSave = value; },
    failChestSave: (value: boolean) => { failChestSave = value; },
  };
}

test('location chest keeps ownership and rolls both inventories back on a failed transfer', async () => {
  const { inventory, seed, transactions, state, failChestSave } = fixture();
  const depositor = seed('Вкладчик'), recipient = seed('Спутник'), location = randomUUID();
  const chest = await transactions.run(context => inventory.createLocationChest(location, 'Сундук', 24, context));
  const ore = (await inventory.get(depositor.id)).items.find(item => item.itemId === 'iron-ore')!;
  const deposit = { direction: 'deposit' as const, instanceId: ore.id, quantity: 3 };
  const before = structuredClone(state());
  failChestSave(true);
  await assert.rejects(transactions.run(context =>
    inventory.moveLocationChest(depositor.id, location, chest, deposit, seedContent, context)), /chest persistence failed/);
  assert.deepEqual(state(), before);
  failChestSave(false);
  const moved = await transactions.run(context =>
    inventory.moveLocationChest(depositor.id, location, chest, deposit, seedContent, context));
  const view = await transactions.run(context => inventory.readLocationChest(recipient.id, location, chest, seedContent, context));
  const sharedItem = view.items.find(item => item.id === moved.itemIds[0]);
  assert.equal(sharedItem?.ownerId, location);
  assert.equal(sharedItem?.quantity, deposit.quantity);
  assert.deepEqual(sharedItem?.actions.map(action => action.id), ['inspect', 'transfer']);
  assert.equal(view.items.find(item => item.id === ore.id), undefined);
  assert.equal(await transactions.run(context => inventory.locationChestStatus(location, chest, true, context)), 'not-empty');
  await assert.rejects(transactions.run(context =>
    inventory.readLocationChest(recipient.id, randomUUID(), chest, seedContent, context)), /Сундук недоступен/);
  const withdraw = { direction: 'withdraw' as const, instanceId: moved.itemIds[0], quantity: deposit.quantity };
  await transactions.run(context => inventory.moveLocationChest(recipient.id, location, chest, withdraw, seedContent, context));
  const taken = (await inventory.get(recipient.id)).items.find(item => item.id === withdraw.instanceId);
  assert.equal(taken?.ownerId, recipient.id);
  assert.equal(taken?.inventoryId, recipient.id);
  assert.equal(await transactions.run(context => inventory.locationChestStatus(location, chest, true, context)), 'removed');
});

test('inventory service persists equip, replacement and unequip with character projections and replay receipts', async () => {
  const f = fixture(), hero = f.seed('Воин');
  const sword = (await f.inventory.get(hero.id)).items.find(item => item.itemId === 'iron-sword')!;
  const operationId = randomUUID();
  const equipped = await f.inventory.execute({ type: 'equip', instanceId: sword.id }, operationId);
  assert.equal((await f.inventory.get(hero.id)).items.find(item => item.id === sword.id)?.equippedSlot, 'main-hand');
  assert.equal(f.state().characters[hero.id].equipmentBonuses?.attack, 3);
  assert.ok(!f.state().characters[hero.id].inventory.some(stack => stack.itemId === 'iron-sword'));
  assert.deepEqual(await f.inventory.execute({ type: 'equip', instanceId: sword.id }, operationId), equipped);

  const replacement = await f.inventory.receive(hero.id, 'iron-sword', 1, randomUUID());
  await f.inventory.execute({ type: 'equip', instanceId: replacement.itemIds[0] }, randomUUID());
  const replaced = await f.inventory.get(hero.id);
  assert.equal(replaced.items.find(item => item.id === sword.id)?.equippedSlot, null);
  assert.equal(replaced.items.find(item => item.id === replacement.itemIds[0])?.equippedSlot, 'main-hand');
  assert.equal(f.state().characters[hero.id].equipmentBonuses?.attack, 3);
  assert.equal(f.state().characters[hero.id].inventory.find(stack => stack.itemId === 'iron-sword')?.quantity, 1);

  await f.inventory.execute({ type: 'unequip', instanceId: replacement.itemIds[0] }, randomUUID());
  assert.ok((await f.inventory.get(hero.id)).items.every(item => !item.equippedSlot));
  assert.equal(f.state().characters[hero.id].equipmentBonuses?.attack ?? 0, 0);
  assert.equal(f.state().characters[hero.id].inventory.find(stack => stack.itemId === 'iron-sword')?.quantity, 2);
});

test('equipment sample grant preserves development and equipped items; replay keeps the saved random rolls', async () => {
  const f = fixture(), hero = f.seed('Сравнение');
  const sword = (await f.inventory.get(hero.id)).items.find(item => item.itemId === 'iron-sword')!;
  await f.inventory.execute({ type: 'equip', instanceId: sword.id }, randomUUID());
  Object.assign(f.state().characters[hero.id], { level: 3, experience: 70, skillPoints: 2, learnedSkillIds: ['strike'], skillLevels: { strike: 2 } });
  const before = structuredClone(f.state().characters[hero.id]);
  const result = await f.inventory.seedEquipmentSamples(hero.id);
  assert.equal(result.createdItems!.length, 14);
  assert.equal(f.state().inventories[hero.id].items.find(item => item.id === sword.id)!.equippedSlot, 'main-hand');
  const after = f.state().characters[hero.id];
  assert.deepEqual({ ...after, inventory: before.inventory }, before);
  const committed = structuredClone(f.state());
  assert.deepEqual(await f.inventory.seedEquipmentSamples(hero.id), result);
  assert.deepEqual(f.state(), committed);
});

test('a sample grant persistence failure rolls back instances, projections and receipt; retry issues one complete set', async () => {
  const f = fixture(), hero = f.seed('Откат набора'), before = structuredClone(f.state());
  f.failSave(true);
  await assert.rejects(f.inventory.seedEquipmentSamples(hero.id), /inventory persistence failed/);
  assert.deepEqual(f.state(), before);
  f.failSave(false);
  assert.equal((await f.inventory.seedEquipmentSamples(hero.id)).createdItems!.length, 14);
});

test('active battles block equip, replacement and unequip; views explain the block and rejected receipts roll back', async () => {
  const f = fixture(), hero = f.seed('Участник'), other = f.seed('Вне боя');
  const sword = (await f.inventory.get(hero.id)).items.find(item => item.itemId === 'iron-sword')!;
  const equipId = randomUUID();
  const equipped = await f.inventory.execute({ type: 'equip', instanceId: sword.id }, equipId);
  const received = await f.inventory.receive(hero.id, 'iron-sword', 1, randomUUID());
  const replacementId = received.itemIds[0];
  f.state().activeCharacters.push(hero.id);
  const view = await f.inventory.get(hero.id);
  for (const [instanceId, actionId] of [[sword.id, 'unequip'], [replacementId, 'equip']]) {
    const action = view.items.find(item => item.id === instanceId)!.actions.find(action => action.id === actionId)!;
    assert.equal(action.enabled, false); assert.match(action.reason!, /активного боя/);
  }
  const before = structuredClone(f.state()), failedId = randomUUID();
  await assert.rejects(f.inventory.execute({ type: 'unequip', instanceId: sword.id }, failedId), error => (error as { getStatus(): number }).getStatus() === 409);
  await assert.rejects(f.inventory.execute({ type: 'equip', instanceId: replacementId }, randomUUID()), /активного боя/);
  assert.deepEqual(f.state(), before);
  // Returning a committed receipt does not perform a new equipment mutation.
  assert.deepEqual(await f.inventory.execute({ type: 'equip', instanceId: sword.id }, equipId), equipped);
  assert.deepEqual(f.state(), before);
  const otherSword = (await f.inventory.get(other.id)).items.find(item => item.itemId === 'iron-sword')!;
  await f.inventory.execute({ type: 'equip', instanceId: otherSword.id }, randomUUID());
  f.state().activeCharacters = [];
  await f.inventory.execute({ type: 'unequip', instanceId: sword.id }, failedId);
  assert.equal((await f.inventory.get(hero.id)).items.find(item => item.id === sword.id)!.equippedSlot, null);
});

test('inventory service persists transfers for both owners and replays deletion without double consumption', async () => {
  const f = fixture(), source = f.seed('Даритель'), target = f.seed('Получатель');
  const ore = (await f.inventory.get(source.id)).items.find(item => item.itemId === 'iron-ore')!;
  const moved = await f.inventory.execute({ type: 'transfer', instanceId: ore.id, targetInventoryId: target.id, quantity: 3 }, randomUUID());
  assert.equal(f.state().characters[source.id].inventory.find(stack => stack.itemId === 'iron-ore')?.quantity, seedContent.balance.starterItems.find(stack => stack.itemId === 'iron-ore')!.quantity - 3);
  assert.equal(f.state().characters[target.id].inventory.find(stack => stack.itemId === 'iron-ore')?.quantity, seedContent.balance.starterItems.find(stack => stack.itemId === 'iron-ore')!.quantity + 3);
  assert.equal((await f.inventory.get(target.id)).items.find(item => item.id === moved.itemIds[0])?.ownerId, target.id);
  const operationId = randomUUID(), command = { type: 'delete' as const, instanceId: moved.itemIds[0], quantity: 3 };
  const removed = await f.inventory.execute(command, operationId);
  assert.deepEqual(await f.inventory.execute(command, operationId), removed);
  assert.ok(!(await f.inventory.get(target.id)).items.some(item => item.id === moved.itemIds[0]));
  assert.equal(f.state().characters[target.id].inventory.find(stack => stack.itemId === 'iron-ore')?.quantity, seedContent.balance.starterItems.find(stack => stack.itemId === 'iron-ore')!.quantity);
});

test('a failed scroll save rolls back the skill and item, then a retry consumes the scroll exactly once', async () => {
  const f = fixture(), hero = f.seed('Ученик');
  const scroll = (await f.inventory.get(hero.id)).items.find(item => item.itemId === 'ember-scroll')!;
  const command = { type: 'read' as const, instanceId: scroll.id }, operationId = randomUUID();
  const before = structuredClone(f.state());
  f.failSave(true);
  await assert.rejects(f.inventory.execute(command, operationId), /inventory persistence failed/);
  assert.deepEqual(f.state(), before);
  f.failSave(false);
  const result = await f.inventory.execute(command, operationId);
  assert.ok(f.state().characters[hero.id].learnedSkillIds.includes('ember'));
  assert.ok(!(await f.inventory.get(hero.id)).items.some(item => item.id === scroll.id));
  assert.ok(!f.state().characters[hero.id].inventory.some(stack => stack.itemId === 'ember-scroll'));
  assert.deepEqual(await f.inventory.execute(command, operationId), result);
});
