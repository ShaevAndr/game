import { MongoClient } from 'mongodb';
import seed from './catalog.json' with { type: 'json' };
import { validateCatalog } from './probe.mjs';

function mergeStartingItems(base, overrides) {
  return [...new Map([...base, ...overrides].map(row => [row.itemId, row])).values()];
}

export async function openStore({ memory = false, url = process.env.NOA_MONGO_URL ?? 'mongodb://127.0.0.1:27017', database = process.env.NOA_MONGO_DB ?? 'noa_sandbox', demo } = {}) {
  const demoIds = new Set(demo?.items.map(item => item.id));
  const demoRecipeIds = new Set(demo?.recipes.map(recipe => recipe.id));
  const demoWorld = id => !!demo && id.startsWith('seasonal-demo:');
  if (memory) {
    const worlds = new Map();
    const memoryCatalog = id => !demoWorld(id) ? seed : {
      items: [...seed.items, ...demo.items], recipes: [...seed.recipes, ...demo.recipes],
      groups: demo.groups, startingItems: mergeStartingItems(seed.startingItems, demo.startingItems),
    };
    return {
      catalog: async (id = 'sandbox') => structuredClone(memoryCatalog(id)),
      load: async (id = 'sandbox') => structuredClone(worlds.get(id) ?? null),
      async save(state, expected, id = 'sandbox') {
        if ((worlds.get(id)?.revision ?? null) !== expected) throw new Error('Состояние стенда изменилось');
        worlds.set(id, structuredClone(state));
      },
      close: async () => {},
    };
  }
  if (!/^(noa_sandbox|test_noa_[a-f0-9]+)$/.test(database)) throw new Error('Стенду разрешена только отдельная база noa_sandbox или изолированная test_noa_*');
  const client = new MongoClient(url, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db(database), worlds = db.collection('worlds');
  try {
    for (const [collection, rows] of [['items', [...seed.items, ...(demo?.items ?? [])]], ['recipes', [...seed.recipes, ...(demo?.recipes ?? [])]], ['groups', demo?.groups ?? []]]) {
      await db.collection(collection).createIndex({ id: 1 }, { unique: true });
      if (rows.length) await db.collection(collection).bulkWrite(rows.map(row => ({ updateOne: { filter: { id: row.id }, update: { $setOnInsert: row }, upsert: true } })));
    }
    await db.collection('settings').updateOne({ id: 'starting-items' }, { $setOnInsert: { id: 'starting-items', items: seed.startingItems } }, { upsert: true });
    if (demo) await db.collection('settings').updateOne({ id: 'seasonal-starting-items' },
      { $setOnInsert: { id: 'seasonal-starting-items', items: demo.startingItems } }, { upsert: true });
  } catch (error) { await client.close(); throw error; }
  return {
    async catalog(id = 'sandbox') {
      const seasonal = demoWorld(id);
      const [items, recipes, settings, groups, seasonalSettings] = await Promise.all([
        db.collection('items').find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(),
        db.collection('recipes').find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(),
        db.collection('settings').findOne({ id: 'starting-items' }),
        db.collection('groups').find({}, { projection: { _id: 0 } }).sort({ id: 1 }).toArray(),
        seasonal && db.collection('settings').findOne({ id: 'seasonal-starting-items' }),
      ]);
      const starter = seasonalSettings
        ? mergeStartingItems(settings.items, seasonalSettings.items)
        : settings.items;
      return validateCatalog({
        items: seasonal ? items : items.filter(item => !demoIds.has(item.id)),
        recipes: seasonal ? recipes : recipes.filter(recipe => !demoRecipeIds.has(recipe.id)),
        groups, startingItems: starter,
      });
    },
    async load(id = 'sandbox') { return (await worlds.findOne({ _id: id }))?.state ?? null; },
    async save(state, expected, id = 'sandbox') {
      if (expected === null) { await worlds.insertOne({ _id: id, revision: state.revision, state }); return; }
      const result = await worlds.replaceOne({ _id: id, revision: expected }, { _id: id, revision: state.revision, state });
      if (result.matchedCount !== 1) throw Object.assign(new Error('Состояние изменилось. Обнови стенд и повтори действие'), { code: 'REVISION_CONFLICT' });
    },
    close: () => client.close(),
  };
}
