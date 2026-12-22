import 'reflect-metadata';
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { worldMapCatalogSchema } from '@game/core';
import { Database } from '../src/infrastructure/database/database.service';
import { saveWorldMapCatalog } from '../src/infrastructure/database/seeds/world-maps';
import initial from '../src/infrastructure/database/seeds/world-maps.json';

async function main() {
  const relativePath = process.argv[2];
  const raw = relativePath ? JSON.parse(await readFile(resolve(process.env.INIT_CWD ?? process.cwd(), relativePath), 'utf8')) : initial;
  const catalog = worldMapCatalogSchema.parse(raw);
  const database = new Database();
  try {
    await database.run(context => saveWorldMapCatalog(database.session(context), catalog));
    console.log(`Карты: ${catalog.maps.length}. Локации: ${catalog.locations.length}.`);
  } finally { await database.onApplicationShutdown(); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
