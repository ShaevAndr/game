import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InventoryResult, InventoryState, ItemQuality, ItemInstance, ItemStack, Item, SkillEffect, consumableEffects } from '@game/core';
import { Database } from '../../../infrastructure/database/database.service';
import { TransactionContext } from '../../../shared/application/unit-of-work';
import { InventoryRepository } from '../ports/inventory.repository';

type ItemRow = { effects?: SkillEffect[] | null; item_level?: number; definition_version?: number; quality?: ItemQuality | null; id: string; owner_id: string; inventory_id: string | null; item_id: string; quantity: number; equipped_slot: string | null };
function instance(row: ItemRow): ItemInstance {
  return { ...(row.effects ? { effects: row.effects } : {}), ...(row.item_level != null ? { itemLevel: row.item_level } : {}), ...(row.definition_version != null ? { definitionVersion: row.definition_version } : {}), ...(row.quality ? { quality: row.quality } : {}), id: row.id, ownerId: row.owner_id, inventoryId: row.inventory_id, itemId: row.item_id, quantity: row.quantity, equippedSlot: row.equipped_slot };
}

@Injectable()
export class PostgresInventoryRepository extends InventoryRepository {
  constructor(@Inject(Database) private readonly db: Database) { super(); }

  async ensurePrimary(ownerId: string, initial: ItemStack[], limits: Record<string, number>, context: TransactionContext, definitions: Item[] = []) {
    const tx = this.db.session(context);
    const created = await tx.insertInto('inventories').values({ id: ownerId, owner_id: ownerId, name: 'Рюкзак', capacity: 50, is_primary: true })
      .onConflict(conflict => conflict.column('id').doNothing()).returning('id').executeTakeFirst();
    if (!created) return;
    const rows: ItemRow[] = [];
    for (const stack of initial) {
      const limit = limits[stack.itemId] ?? 99;
      for (let remaining = stack.quantity; remaining > 0;) {
        const quantity = Math.min(remaining, limit);
        rows.push({ id: randomUUID(), owner_id: ownerId, inventory_id: ownerId, item_id: stack.itemId, item_level: definitions.find(item => item.id === stack.itemId)?.itemLevel ?? 1, definition_version: definitions.find(item => item.id === stack.itemId)?.version ?? 1, quantity, equipped_slot: null, effects: stack.effects ?? consumableEffects(definitions.find(item => item.id === stack.itemId) ?? {}) });
        remaining -= quantity;
      }
    }
    if (rows.length) await tx.insertInto('item_instances').values(rows.map(({ quality, effects, ...row }) => ({ ...row, effects: effects?.length ? JSON.stringify(effects) : null }))).execute();
    if (rows.length > 50) await tx.updateTable('inventories').set({ capacity: rows.length }).where('id', '=', ownerId).execute();
  }

  async load(ownerId: string, context: TransactionContext): Promise<InventoryState> {
    const tx = this.db.session(context);
    const [inventories, items] = await Promise.all([
      tx.selectFrom('inventories').selectAll().where('owner_id', '=', ownerId).orderBy('is_primary', 'desc').orderBy('id').execute(),
      tx.selectFrom('item_instances').selectAll().where('owner_id', '=', ownerId).orderBy('id').execute(),
    ]);
    return { ownerId, inventories: inventories.map(row => ({ id: row.id, ownerId, name: row.name, capacity: row.capacity, primary: row.is_primary })), items: items.map(instance) };
  }

  async instance(id: string, context?: TransactionContext) {
    const row = await this.db.session(context).selectFrom('item_instances').selectAll().where('id', '=', id).executeTakeFirst();
    return row ? instance(row) : undefined;
  }
  async inventoryOwner(id: string, context?: TransactionContext) { return (await this.db.session(context).selectFrom('inventories').select('owner_id').where('id', '=', id).executeTakeFirst())?.owner_id; }

  async save(states: InventoryState[], context: TransactionContext) {
    const tx = this.db.session(context);
    const items = states.flatMap(state => state.items);
    const ownerIds = states.map(state => state.ownerId);
    let remove = tx.deleteFrom('item_instances').where('owner_id', 'in', ownerIds);
    if (items.length) remove = remove.where('id', 'not in', items.map(item => item.id));
    await remove.execute();
    for (const inventory of states.flatMap(state => state.inventories)) {
      await tx.insertInto('inventories').values({ id: inventory.id, owner_id: inventory.ownerId, name: inventory.name, capacity: inventory.capacity, is_primary: inventory.primary })
        .onConflict(conflict => conflict.column('id').doUpdateSet({ name: inventory.name, capacity: inventory.capacity })).execute();
    }
    // Release previous equipment slots before filling them: the unique index is immediate.
    const ordered = [...items].sort((left, right) => Number(!!left.equippedSlot) - Number(!!right.equippedSlot));
    for (const item of ordered) {
      const row = { effects: item.effects ? JSON.stringify(item.effects) : null, item_level: item.itemLevel ?? 1, definition_version: item.definitionVersion ?? 1, quality: item.quality ? JSON.stringify(item.quality) : null, id: item.id, owner_id: item.ownerId, inventory_id: item.inventoryId, item_id: item.itemId, quantity: item.quantity, equipped_slot: item.equippedSlot };
      await tx.insertInto('item_instances').values(row).onConflict(conflict => conflict.column('id').doUpdateSet(row)).execute();
    }
  }

  async deleteEmptyContainer(ownerId: string, inventoryId: string, context: TransactionContext) {
    const row = await this.db.session(context).deleteFrom('inventories')
      .where('id', '=', inventoryId).where('owner_id', '=', ownerId).where('is_primary', '=', false)
      .where(({ not, exists, selectFrom }) => not(exists(selectFrom('item_instances').select('id')
        .whereRef('item_instances.inventory_id', '=', 'inventories.id'))))
      .returning('id').executeTakeFirst();
    return row !== undefined;
  }

  async saveGroundItem(id: string, item: ItemInstance, expiresAt: number, context: TransactionContext) {
    await this.db.session(context).insertInto('inventory_ground_items')
      .values({ id, owner_id: item.ownerId, item: JSON.stringify(item), expires_at: new Date(expiresAt) }).execute();
  }

  async takeGroundItem(ownerId: string, id: string, now: number, context: TransactionContext) {
    const row = await this.db.session(context).deleteFrom('inventory_ground_items')
      .where('id', '=', id).where('owner_id', '=', ownerId).where('expires_at', '>', new Date(now)).returning('item').executeTakeFirst();
    return row?.item;
  }

  async deleteExpiredGroundItems(ownerId: string, now: number, context: TransactionContext) {
    await this.db.session(context).deleteFrom('inventory_ground_items')
      .where('owner_id', '=', ownerId).where('expires_at', '<=', new Date(now)).execute();
  }

  async insertLocationChest(locationId: string, chestId: string, state: InventoryState, context: TransactionContext) {
    await this.db.session(context).insertInto('inventory_location_chests')
      .values({ id: chestId, location_id: locationId, data: JSON.stringify(state) }).execute();
  }

  async lockLocationChest(locationId: string, chestId: string, context: TransactionContext) {
    const row = await this.db.session(context).selectFrom('inventory_location_chests').select('data')
      .where('id', '=', chestId).where('location_id', '=', locationId).forUpdate().executeTakeFirst();
    return row?.data;
  }

  async saveLocationChest(locationId: string, chestId: string, state: InventoryState, context: TransactionContext) {
    await this.db.session(context).updateTable('inventory_location_chests').set({ data: JSON.stringify(state) })
      .where('id', '=', chestId).where('location_id', '=', locationId).returning('id').executeTakeFirstOrThrow();
  }

  async deleteLocationChest(locationId: string, chestId: string, context: TransactionContext) {
    await this.db.session(context).deleteFrom('inventory_location_chests')
      .where('id', '=', chestId).where('location_id', '=', locationId).returning('id').executeTakeFirstOrThrow();
  }

  async claimOperation(id: string, signature: string, context: TransactionContext) {
    const tx = this.db.session(context);
    await tx.insertInto('inventory_operations').values({ id, signature, result: null }).onConflict(conflict => conflict.column('id').doNothing()).execute();
    return tx.selectFrom('inventory_operations').select(['signature', 'result']).where('id', '=', id).forUpdate().executeTakeFirstOrThrow();
  }
  async finishOperation(id: string, result: InventoryResult, context: TransactionContext) {
    await this.db.session(context).updateTable('inventory_operations').set({ result: JSON.stringify(result) }).where('id', '=', id).execute();
  }
}
