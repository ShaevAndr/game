import 'reflect-metadata';
import { demoAccounts, waterFillingRecipe } from '@game/core';
import { NestFactory } from '@nestjs/core';
import { config } from 'dotenv';
import { resolve } from 'node:path';

config({ path: resolve(process.cwd(), '../../.env') });
config();

const ownerId = 'de000000-0000-4000-8000-000000000001';
const materials = [
  { itemId: 'flint', quantity: 12, operationId: 'ad000000-0000-4000-8000-000000000001' },
  { itemId: 'oak-wood', quantity: 16, operationId: 'ad000000-0000-4000-8000-000000000002' },
  { itemId: 'tree-resin', quantity: 3, operationId: 'ad000000-0000-4000-8000-000000000003' },
  { ...waterFillingRecipe.ingredients[0], operationId: 'ad000000-0000-4000-8000-000000000004' },
  { itemId: 'flint', quantity: 52, operationId: 'ad000000-0000-4000-8000-000000000005' },
  { itemId: 'oak-wood', quantity: 48, operationId: 'ad000000-0000-4000-8000-000000000006' },
  { itemId: 'tree-resin', quantity: 3, operationId: 'ad000000-0000-4000-8000-000000000007' },
  { itemId: 'healing-herb', quantity: 4, operationId: 'ad000000-0000-4000-8000-000000000008' },
  { itemId: 'flint', quantity: 32, operationId: 'ad000000-0000-4000-8000-000000000009' },
  { itemId: 'oak-wood', quantity: 32, operationId: 'ad000000-0000-4000-8000-000000000010' },
  { itemId: 'tree-resin', quantity: 90, operationId: 'ad000000-0000-4000-8000-000000000011' },
  { itemId: 'digging-shovel', quantity: 1, operationId: 'ad000000-0000-4000-8000-000000000012' },
  { itemId: 'herbal-sickle', quantity: 1, operationId: 'ad000000-0000-4000-8000-000000000013' },
];

async function main() {
  const { AppModule } = await import('../src/app.module');
  const { InventoryService } = await import('../src/modules/inventory/application/inventory.service');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const inventory = app.get(InventoryService);
    for (const { operationId, ...material } of materials) {
      await inventory.execute({ type: 'receive', ownerId, ...material }, operationId, demoAccounts[0]!.id);
    }
    console.log('Демонстрационные материалы Искры записаны в канонический инвентарь.');
  } finally {
    await app.close();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
