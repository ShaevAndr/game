import { Inject, Injectable } from '@nestjs/common';
import type { HomeBaseState } from '@game/core';
import { Database } from '../../../infrastructure/database/database.service';
import type { TransactionContext } from '../../../shared/application/unit-of-work';
import { HomeBaseRepository } from '../ports/home-base.repository';

@Injectable()
export class PostgresHomeBaseRepository extends HomeBaseRepository {
  constructor(@Inject(Database) private readonly database: Database) { super(); }

  async get(characterId: string) {
    const row = await this.database.session().selectFrom('home_bases').select('data').where('character_id', '=', characterId).executeTakeFirst();
    return row?.data;
  }

  async lock(characterId: string, context: TransactionContext) {
    const db = this.database.session(context);
    await db.insertInto('home_bases').values({ character_id: characterId, data: JSON.stringify({ revision: 0, objects: [] }) })
      .onConflict(conflict => conflict.column('character_id').doNothing()).execute();
    const row = await db.selectFrom('home_bases').select('data').where('character_id', '=', characterId).forUpdate().executeTakeFirstOrThrow();
    return row.data;
  }

  async save(characterId: string, state: HomeBaseState, context: TransactionContext) {
    await this.database.session(context).updateTable('home_bases').set({ data: JSON.stringify(state) })
      .where('character_id', '=', characterId).execute();
  }

  async operation(characterId: string, operationId: string, context: TransactionContext) {
    const row = await this.database.session(context).selectFrom('home_base_operations').select('signature')
      .where('character_id', '=', characterId).where('operation_id', '=', operationId).executeTakeFirst();
    return row?.signature;
  }

  async record(characterId: string, operationId: string, signature: string, context: TransactionContext) {
    await this.database.session(context).insertInto('home_base_operations')
      .values({ character_id: characterId, operation_id: operationId, signature }).execute();
  }
}
