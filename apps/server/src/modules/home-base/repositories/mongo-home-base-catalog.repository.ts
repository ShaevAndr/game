import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  homeBaseBlockDefinitionSchema, homeBaseBlockGroupSchema, seasonalHomeBaseBlocks, seasonalHomeBaseGroups,
  type HomeBaseBlockDefinition, type HomeBaseBlockGroup,
} from '@game/core';
import { MongoDatabase } from '../../../infrastructure/mongo/mongo.service';
import { HomeBaseCatalogRepository } from '../ports/home-base-catalog.repository';

@Injectable()
export class MongoHomeBaseCatalogRepository extends HomeBaseCatalogRepository implements OnModuleInit {
  constructor(@Inject(MongoDatabase) private readonly mongo: MongoDatabase) { super(); }

  private get blocks() { return this.mongo.db.collection<HomeBaseBlockDefinition>('homeBaseBlocks'); }
  private get groups() { return this.mongo.db.collection<HomeBaseBlockGroup>('homeBaseBlockGroups'); }

  async onModuleInit() {
    await Promise.all([this.blocks.createIndex({ kind: 1 }, { unique: true }), this.groups.createIndex({ id: 1 }, { unique: true })]);
    await Promise.all([
      this.blocks.bulkWrite(seasonalHomeBaseBlocks.map(block => ({
        updateOne: { filter: { kind: block.kind }, update: { $setOnInsert: block }, upsert: true },
      }))),
      this.groups.bulkWrite(seasonalHomeBaseGroups.map(group => ({
        updateOne: { filter: { id: group.id }, update: { $setOnInsert: group }, upsert: true },
      }))),
    ]);
  }

  async get() {
    const [blocks, groups] = await Promise.all([
      this.blocks.find({}, { projection: { _id: 0 } }).sort({ kind: 1 }).toArray(),
      this.groups.find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(),
    ]);
    const parsedGroups = groups.map(group => homeBaseBlockGroupSchema.parse(group));
    const groupIds = new Set(parsedGroups.map(group => group.id));
    const parsedBlocks = blocks.map(block => homeBaseBlockDefinitionSchema.parse(block));
    for (const block of parsedBlocks) {
      if (block.groupIds.some(id => !groupIds.has(id))) throw new Error(`У блока ${block.kind} указана неизвестная группа`);
    }
    return { blocks: parsedBlocks, groups: parsedGroups };
  }
}
