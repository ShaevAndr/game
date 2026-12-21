import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Battle, BattlefieldOptions, createBoard, Character, emptyEnergy, joinBattle, newBattle, possibleMove, seedContent, startBattle } from '@game/core';
import { BattlefieldService } from '../src/modules/battlefield/application/battlefield.service';
import { InventoryService } from '../src/modules/inventory/application/inventory.service';
import { BattlesService } from '../src/modules/battles/application/battles.service';
import { battleView } from '../src/modules/battles/http/battle-view';
import { BattleEvents } from '../src/modules/battles/ports/battle-events';
import { CharactersService } from '../src/modules/characters/application/characters.service';
import { ContentService } from '../src/modules/content/application/content.service';
import { Database } from '../src/infrastructure/database/database.service';
import { PostgresCharactersRepository } from '../src/modules/characters/repositories/postgres-characters.repository';
import { PostgresBattlesRepository } from '../src/modules/battles/repositories/postgres-battles.repository';
import { PostgresRewardsRepository } from '../src/modules/rewards/repositories/postgres-rewards.repository';
import { PostgresBattleArchiveOutbox } from '../src/modules/battle-history/repositories/postgres-battle-archive-outbox';
import { BattleHistoryRepository } from '../src/modules/battle-history/ports/battle-history.repository';
import { BattleHistoryService } from '../src/modules/battle-history/application/battle-history.service';
import { TaskQueue } from '../src/shared/application/task-queue.port';
import { RewardsService } from '../src/modules/rewards/application/rewards.service';
import { SkillsService } from '../src/modules/skills/application/skills.service';
import { SkillsCatalogService } from '../src/modules/skills/application/skills-catalog.service';
import { IdentityService } from '../src/modules/identity/application/identity.service';

const winnerId = '00000000-0000-4000-8000-000000000001', loserId = '00000000-0000-4000-8000-000000000002';
const battleId = '00000000-0000-4000-8000-000000000003';
const hero = (id: string): Character => ({ id, name: id === winnerId ? 'Winner' : 'Loser', level: 1, experience: 0, skillPoints: 2, learnedSkillIds: ['strike'], stats: { ...seedContent.balance.characterStats }, energy: emptyEnergy(), inventory: [], createdAt: new Date().toISOString() });
interface State { characters: Record<string, { data: Character }>; battles: Record<string, { data: Battle; version: number }>; receipts: string[]; outbox: Record<string, Battle> }
/** Transactional test double: exercises service rollback and command races without a running PostgreSQL. */
function fixture(kind: 'duel' | 'bot' = 'duel', battlefield: BattlefieldOptions = {}) {
  const winner = hero(winnerId), loser = hero(loserId);
  const battle = newBattle(battleId, 'test', kind, 'on-match', winner, seedContent, battlefield);
  if (kind === 'duel') joinBattle(battle, loser, 1); startBattle(battle, () => 0); battle.fighters[0].stats.attack = 1000;
  battle.phase = 'choose'; battle.matchedElements = ['physical']; battle.fighters[0].skillEnergy = 30;
  if (battle.battlefield!.elementTypes.includes('physical') && battle.battlefield!.elementTypes.includes('water')) {
    const { rows, cols } = battle.battlefield!.size;
    battle.board = Array.from({ length: rows }, (_, row) => Array.from({ length: cols }, (_, col) => (row + col) % 2 ? 'water' : 'physical'));
  }
  let state: State = { characters: { [winnerId]: { data: winner }, [loserId]: { data: loser } }, battles: { [battleId]: { data: battle, version: 0 } }, receipts: [], outbox: {} };
  let tail = Promise.resolve(), failCharacterWrite = false, failOutboxWrite = false;
  const locks: string[] = [], published: Battle[] = [];
  const database = {
    sql: { transaction: () => ({ execute: async (callback: (tx: unknown) => Promise<unknown>) => {
      const previous = tail; let release!: () => void; tail = new Promise<void>(resolve => { release = resolve; }); await previous;
      const draft = structuredClone(state);
      const tx = {
        selectFrom: (table: 'battles' | 'characters') => {
          let id = '', locked = false;
          const query = { selectAll: () => query, select: () => query, where: (_column: string, _operator: string, value: string) => { id = value; return query; }, forUpdate: () => { locked = true; return query; }, executeTakeFirst: async () => { assert.ok(locked, `${table} must use FOR UPDATE`); locks.push(`${table}:${id}`); return structuredClone(draft[table][id]); } };
          return query;
        },
        updateTable: (table: 'battles' | 'characters') => {
          let id = '', values: { data: string; version?: number };
          const query = { set: (value: typeof values) => { values = value; return query; }, where: (_column: string, _operator: string, value: string) => { id = value; return query; }, execute: async () => {
            if (table === 'characters' && failCharacterWrite) { failCharacterWrite = false; throw new Error('simulated persistence failure'); }
            if (table === 'characters') draft.characters[id] = { data: JSON.parse(values.data) };
            else draft.battles[id] = { data: JSON.parse(values.data), version: values.version! };
          } }; return query;
        },
        insertInto: (table: string) => {
          if (table === 'battle_archive_outbox') {
            let value: { id: string; data: string };
            const query = { values: (v: typeof value) => { value = v; return query; }, onConflict: () => query, execute: async () => {
              if (failOutboxWrite) { failOutboxWrite = false; throw new Error('simulated outbox failure'); }
              draft.outbox[value.id] ??= JSON.parse(value.data);
            } }; return query;
          }
          assert.equal(table, 'battle_rewards'); let value: { battle_id: string; character_id: string; experience: number };
          const query = { values: (v: typeof value) => { value = v; return query; }, onConflict: () => query, returning: () => query, executeTakeFirst: async () => {
            const key = `${value.battle_id}:${value.character_id}`; if (draft.receipts.includes(key)) return undefined;
            draft.receipts.push(key); return { character_id: value.character_id };
          } }; return query;
        },
      };
      try { const result = await callback(tx); state = draft; return result; } finally { release(); }
    } }) },
  } as unknown as Database;
  // Use the production transaction manager and repository adapters over the transactional SQL double.
  const adapter = new Database();
  Object.defineProperty(adapter, 'sql', { value: database.sql });
  const content = { get: async () => structuredClone(seedContent) } as unknown as ContentService;
  const events = { publish: (b: Battle) => { published.push(structuredClone(b)); } } as BattleEvents;
  const characters = new CharactersService(new PostgresCharactersRepository(adapter), content);
  const skills = new SkillsService(adapter, characters, content, {} as SkillsCatalogService);
  const inventory = { state: async (ownerId: string) => ({ ownerId, inventories: [], items: [] }) } as unknown as InventoryService;
  const rewards = new RewardsService(new PostgresRewardsRepository(adapter), characters, inventory);
  const history = new BattleHistoryService(new PostgresBattleArchiveOutbox(adapter), {} as BattleHistoryRepository, {} as TaskQueue);
  const battles = new PostgresBattlesRepository(adapter);
  battles.hasActiveCharacter = async id => Object.values(state.battles).some(row => row.data.status === 'active' && row.data.fighters.some(f => f.characterId === id));
  battles.lockMatchmaking = async () => {};
  battles.cancelChallenges = async () => {};
  battles.arenaState = async () => ({ incoming: [], outgoing: [], activeBattleId: null });
  let time = 100000;
  battles.expired = async now => Object.values(state.battles).filter(row => row.data.status === 'active' && row.data.turnDeadlineAt !== undefined && row.data.turnDeadlineAt <= now).map(row => row.data.id);
  const service = new BattlesService(adapter, battles, characters, content, rewards, history, events, new BattlefieldService(), inventory, { now: () => time, random: () => 0 }, {} as IdentityService);
  const command = () => ({ characterId: winnerId, version: 0, action: { type: 'skill', skillId: 'strike', targetId: battle.fighters[1].id } });
  return { inventory, service, characters, skills, command, published, locks, setTime: (now: number) => { time = now; }, state: () => state, failWrite: () => { failCharacterWrite = true; }, failOutbox: () => { failOutboxWrite = true; } };
}
test('server timeout advances an abandoned turn exactly once under concurrent ticks', async () => {
  const f = fixture(), battle = f.state().battles[battleId].data;
  battle.phase = 'before'; battle.turnDeadlineAt = 100000;
  const board = structuredClone(battle.board);
  await Promise.all([f.service.expireTurns(), f.service.expireTurns()]);
  const current = f.state().battles[battleId].data;
  assert.equal(current.activeId, loserId); assert.equal(current.version, 1);
  assert.deepEqual(current.board, board); assert.equal(current.turnDeadlineAt, 130000);
  assert.equal(f.published.length, 1);
});

test('a command arriving after its deadline cannot cast a finishing skill or grant rewards', async () => {
  const f = fixture(), battle = f.state().battles[battleId].data;
  battle.turnDeadlineAt = 100000;
  const result = await f.service.command(battleId, f.command());
  assert.equal(result.status, 'active'); assert.equal(result.activeId, loserId);
  assert.equal(result.fighters.find(fighter => fighter.id === loserId)!.hp, 240);
  assert.equal(f.state().receipts.length, 0);
});

test('a successful swap that opens skill selection does not reset the turn deadline', async () => {
  const f = fixture(), battle = f.state().battles[battleId].data;
  battle.phase = 'before'; battle.turnDeadlineAt = 125000;
  const result = await f.service.command(battleId, { characterId: winnerId, version: 0,
    action: { type: 'swap', from: { row: 1, col: 1 }, to: { row: 1, col: 2 } } });
  assert.equal(result.phase, 'choose'); assert.equal(result.activeId, winnerId);
  assert.equal(result.turnDeadlineAt, 125000);
});

test('duplicate concurrent winning commands award experience exactly once', async () => {
  const f = fixture(), results = await Promise.allSettled([f.service.command(battleId, f.command()), f.service.command(battleId, f.command())]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const c = f.state().characters[winnerId].data;
  assert.equal(c.level, 2); assert.equal(c.experience, 0); assert.equal(c.skillPoints, 3); assert.equal(f.state().receipts.length, 1);
  assert.equal(f.state().characters[loserId].data.experience, 0); assert.equal(f.published.length, 1);
  assert.deepEqual(f.published[0].rewards, [{ characterId: winnerId, experience: 100, levelsGained: 1 }]);
});
test('failure while writing the reward rolls back battle, receipt and experience', async () => {
  const f = fixture(); f.failWrite(); await assert.rejects(f.service.command(battleId, f.command()), /persistence failure/);
  assert.equal(f.state().battles[battleId].data.status, 'active'); assert.equal(f.state().receipts.length, 0); assert.equal(f.state().characters[winnerId].data.level, 1); assert.equal(f.published.length, 0);
  await f.service.command(battleId, f.command()); assert.equal(f.state().receipts.length, 1); assert.equal(f.state().characters[winnerId].data.level, 2);
});
test('persisted receipt prevents a second reward even if a finishing snapshot is replayed', async () => {
  const f = fixture(); f.state().receipts.push(`${battleId}:${winnerId}`); await f.service.command(battleId, f.command());
  assert.equal(f.state().characters[winnerId].data.level, 1); assert.equal(f.state().receipts.length, 1); assert.deepEqual(f.state().battles[battleId].data.rewards, []);
});
test('concurrent victories in different instances preserve both rewards', async () => {
  const f = fixture(), otherId = '00000000-0000-4000-8000-000000000004';
  f.state().battles[otherId] = structuredClone(f.state().battles[battleId]); f.state().battles[otherId].data.id = otherId;
  await Promise.all([f.service.command(battleId, f.command()), f.service.command(otherId, f.command())]);
  const c = f.state().characters[winnerId].data; assert.equal(c.level, 2); assert.equal(c.experience, 100); assert.equal(c.skillPoints, 3); assert.equal(f.state().receipts.length, 2);
});
test('concurrent learning cannot spend the same last skill point twice', async () => {
  const f = fixture(); f.state().characters[winnerId].data.skillPoints = 1;
  const results = await Promise.allSettled([f.skills.learn(winnerId, { skillId: 'ember' }), f.skills.learn(winnerId, { skillId: 'pebble' })]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1); const c = f.state().characters[winnerId].data;
  assert.equal(c.skillPoints, 0); assert.equal(c.learnedSkillIds.length, 2); assert.ok(f.locks.every(l => l.startsWith('characters:')));
});
test('learning validates requirements on the server and rolls back failed changes', async () => {
  const f = fixture(); const initial = structuredClone(f.state().characters[winnerId].data);
  await assert.rejects(f.skills.learn(winnerId, { skillId: 'fireball' }), /уровень|Сначала/); assert.deepEqual(f.state().characters[winnerId].data, initial);
  await f.skills.learn(winnerId, { skillId: 'ember' }); await assert.rejects(f.skills.learn(winnerId, { skillId: 'ember' }), /уже изучен/); assert.equal(f.state().characters[winnerId].data.skillPoints, 1);
});
test('server learning accepts an alternative parent node member and concurrent purchases spend points once', async () => {
  const f = fixture(), hero = f.state().characters[winnerId].data;
  hero.level = 2; hero.stats.attack = 10; hero.skillPoints = 3;
  const before = structuredClone(hero);
  await assert.rejects(f.skills.learn(winnerId, { skillId: 'fireball' }), /любой навык узла/);
  assert.deepEqual(f.state().characters[winnerId].data, before);
  await f.skills.learn(winnerId, { skillId: 'phoenix-warmth' });
  const results = await Promise.allSettled([f.skills.learn(winnerId, { skillId: 'fireball' }), f.skills.learn(winnerId, { skillId: 'fireball' })]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const learned = f.state().characters[winnerId].data;
  assert.equal(learned.skillPoints, 1); assert.ok(learned.learnedSkillIds.includes('fireball'));
  assert.ok(!learned.learnedSkillIds.includes('ember'));
});
test('starting a team lobby freezes the latest learned skills and stats, and content rules', async () => {
  const f = fixture(), room = f.state().battles[battleId].data;
  room.kind = 'team'; room.status = 'waiting'; room.activeId = null;
  for (const skill of room.content.skills) Reflect.deleteProperty(skill, 'learning');
  await f.skills.learn(winnerId, { skillId: 'ember' });
  const started = await f.service.start(battleId, { characterId: winnerId, version: 0 });
  assert.equal(started.status, 'active'); const fighter = started.fighters.find(p => p.characterId === winnerId)!;
  assert.deepEqual(fighter.skillIds, ['strike', 'ember']); assert.equal(fighter.stats.attack, 8);
  assert.ok(started.content.balance.progression); assert.equal(f.state().receipts.length, 0);
  assert.equal(started.combatVersion, 1); assert.equal(started.rule, 'on-match');
  assert.equal(started.battlefield?.elementTypes.length, 6);
});

test('a bot victory grants experience once and never creates an NPC reward', async () => {
  const f = fixture('bot');
  const results = await Promise.allSettled([f.service.command(battleId, f.command()), f.service.command(battleId, f.command())]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(f.state().receipts.length, 1);
  assert.deepEqual(f.state().battles[battleId].data.rewards, [{ characterId: winnerId, experience: 100, levelsGained: 1 }]);
  assert.equal(f.state().characters[winnerId].data.level, 2);
});
test('bot commands return after the automatic NPC turn', async () => {
  const f = fixture('bot'); f.state().battles[battleId].data.fighters[0].stats.attack = 8;
  f.state().battles[battleId].data.fighters[1].skillEnergy = 30;
  const battle = await f.service.command(battleId, f.command());
  assert.equal(battle.status, 'active'); assert.equal(battle.activeId, winnerId);
  assert.ok(battle.fighters[0].hp < battle.fighters[0].stats.maxHp);
  assert.equal(f.state().receipts.length, 0);
});
test('starting a bot lobby uses the latest player stats and learned skills', async () => {
  const f = fixture('bot'), room = f.state().battles[battleId].data;
  room.status = 'waiting'; room.activeId = null; room.fighters = room.fighters.filter(f => !f.npc);
  await f.skills.learn(winnerId, { skillId: 'ember' });
  const battle = await f.service.start(battleId, { characterId: winnerId, version: 0 });
  const bot = battle.fighters.find(f => f.npc)!;
  assert.equal(bot.characterId, undefined); assert.equal(battle.fighters.length, 2);
  assert.deepEqual(bot.skillIds, ['strike', 'ember']); assert.equal(bot.stats.attack, 8);
});

test('winning result stages the final version and rewards in the same transaction', async () => {
  const f = fixture();
  const battle = await f.service.command(battleId, f.command());
  assert.deepEqual(f.state().outbox[battleId], battle);
  assert.equal(battle.version, 1);
  assert.equal(Object.keys(f.state().outbox).length, 1);
});

test('outbox persistence failure rolls back the result and all rewards', async () => {
  const f = fixture(); f.failOutbox();
  await assert.rejects(f.service.command(battleId, f.command()), /outbox failure/);
  assert.equal(f.state().battles[battleId].data.status, 'active');
  assert.equal(f.state().receipts.length, 0);
  assert.equal(f.state().characters[winnerId].data.level, 1);
  assert.deepEqual(f.state().outbox, {});
  assert.equal(f.published.length, 0);
  await f.service.command(battleId, f.command());
  assert.equal(f.state().outbox[battleId].status, 'finished');
});

test('battle commands expose direct and generated removals outside the old eight-column bounds', async () => {
  const f = fixture('duel', { size: { rows: 6, cols: 10 }, elementTypes: ['fire', 'water', 'earth'] });
  f.state().battles[battleId].data.phase = 'before';
  f.state().battles[battleId].data.board = Array.from({ length: 6 }, (_, row) => Array.from({ length: 10 }, (_, col) => (row + col) % 2 ? 'water' : 'fire'));
  const result = await f.service.command(battleId, { characterId: winnerId, version: 0, action: { type: 'swap', from: { row: 1, col: 8 }, to: { row: 1, col: 9 }, targetId: loserId } });
  assert.equal(result.battlefield?.size.cols, 10);
  const report = result.boardMoves![0];
  assert.equal(report.actorId, winnerId);
  assert.deepEqual(report.direct, { count: 6, byType: { fire: 3, water: 3, earth: 0 } });
  assert.equal(report.total.count, report.direct.count + report.generated.count);
  assert.deepEqual(f.state().battles[battleId].data.boardMoves, result.boardMoves);
});

test('automatic NPC moves retain the chosen field types and each actor gets its own reports', async () => {
  const f = fixture('bot', { size: { rows: 5, cols: 10 }, elementTypes: ['fire', 'water', 'earth'] });
  const state = f.state().battles[battleId].data; state.phase = 'before';
  const moved = await f.service.command(battleId, { characterId: winnerId, version: 0, action: { type: 'swap', ...possibleMove(state.board)! } });
  assert.equal(moved.phase, 'choose');
  const result = await f.service.command(battleId, { characterId: winnerId, version: moved.version, action: { type: 'end' } });
  assert.deepEqual([...new Set([...moved.boardMoves ?? [], ...result.boardMoves ?? []].map(move => move.actorId))], [winnerId, 'bot-opponent']);
  assert.ok(result.board.flat().every(type => ['fire', 'water', 'earth'].includes(type)));
  assert.equal(result.activeId, winnerId); assert.equal(result.phase, 'before');
  assert.equal(result.pendingBattlefield, undefined);
});

test('matched combat only rewards the finishing skill and rejects its duplicate atomically', async () => {
  const f = fixture('duel', { size: { rows: 6, cols: 10 }, elementTypes: ['physical', 'water', 'defense'] });
  const state = f.state().battles[battleId].data;
  state.phase = 'before'; state.fighters[0].skillEnergy = 24; state.content = structuredClone(seedContent);
  state.board = Array.from({ length: 6 }, (_, row) => Array.from({ length: 10 }, (_, col) => (row + col) % 2 ? 'water' : 'physical'));
  const moved = await f.service.command(battleId, { characterId: winnerId, version: 0, action: { type: 'swap', from: { row: 1, col: 8 }, to: { row: 1, col: 9 } } });
  assert.equal(moved.status, 'active'); assert.equal(moved.phase, 'choose');
  assert.ok(moved.pendingBattlefield);
  assert.equal('pendingBattlefield' in battleView(moved), false);
  assert.equal(moved.skillChoices!.find(choice => choice.skillId === 'strike')!.matchPowerBps, 15000);
  assert.equal(moved.fighters[1].hp, 240); assert.equal(f.state().receipts.length, 0);
  assert.deepEqual(moved.skillChoices, [{ skillId: 'strike', enabled: true, matchPowerBps: 15000 }]);
  const action = { characterId: winnerId, version: moved.version, action: { type: 'skill', skillId: 'strike', targetId: loserId } };
  const results = await Promise.allSettled([f.service.command(battleId, action), f.service.command(battleId, action)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const finished = f.state().battles[battleId].data;
  assert.equal(finished.status, 'finished');
  assert.ok(finished.boardMoves!.every(report => report.continuation));
  assert.equal(finished.pendingBattlefield, undefined);
  const secondary = moved.pendingBattlefield!.report.generated.count;
  assert.equal(finished.fighters[0].skillEnergy, Math.min(200, moved.fighters[0].skillEnergy! - 1 + secondary * 2));
  assert.equal(f.state().receipts.length, 1); assert.deepEqual(f.state().outbox[battleId], finished);
});

test('committed playback preserves player, bot swap and bot skill checkpoints for REST recovery', async () => {
  const f = fixture('bot', { size: { rows: 6, cols: 10 }, elementTypes: ['physical', 'water', 'defense'] });
  const state = f.state().battles[battleId].data;
  state.phase = 'before'; state.fighters[0].skillEnergy = 0; state.content = structuredClone(seedContent);
  for (const fighter of state.fighters) { fighter.stats.attack = 8; fighter.stats.maxHp = 100000; fighter.hp = 100000; }
  state.board = Array.from({ length: 6 }, (_, row) => Array.from({ length: 10 }, (_, col) => (row + col) % 2 ? 'water' : 'physical'));
  const moved = await f.service.command(battleId, { characterId: winnerId, version: 0, action: { type: 'swap', from: { row: 1, col: 8 }, to: { row: 1, col: 9 } } });
  assert.equal(moved.playback?.length, 1);
  assert.equal(moved.playback[0].activeId, winnerId);
  assert.equal(moved.playback[0].phase, 'choose');
  const next = await f.service.command(battleId, { characterId: winnerId, version: moved.version, action: { type: 'end' } });
  const afterPlayer = next.playback?.find(frame => frame.activeId === 'bot-opponent');
  assert.equal(afterPlayer?.phase, 'before');
  assert.ok(next.playback!.length >= 2);
  assert.equal(next.playback!.at(-1)!.activeId, winnerId);
  assert.equal(next.playback!.at(-1)!.phase, 'before');
  assert.deepEqual(f.state().battles[battleId].data.playback, next.playback);
  assert.deepEqual(next.playback!.at(-1)!.board, next.board);
  assert.ok(next.boardMoves!.every(report => report.steps.every(step => step.cells?.length === step.removed.count && step.boardAfter)));
});


test('a lethal skill-less swap commits once with rewards and archive, and rolls back on archive failure', async () => {
  const f = fixture(), state = f.state().battles[battleId].data;
  state.phase = 'before'; state.fighters[0].skillIds = []; state.fighters[1].hp = 2;
  const command = { characterId: winnerId, version: 0, action: { type: 'swap', from: { row: 1, col: 1 }, to: { row: 1, col: 2 }, targetId: loserId } };
  const before = structuredClone(state);
  f.failOutbox();
  await assert.rejects(f.service.command(battleId, command), /outbox failure/);
  assert.deepEqual(f.state().battles[battleId].data, before);
  assert.equal(f.state().receipts.length, 0); assert.equal(f.published.length, 0);
  const results = await Promise.allSettled([f.service.command(battleId, command), f.service.command(battleId, command)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  const finished = f.state().battles[battleId].data;
  assert.equal(finished.status, 'finished'); assert.equal(finished.winner, 0);
  assert.equal(finished.fighters.find(fighter => fighter.id === loserId)!.hp, 0);
  assert.equal(finished.version, 1); assert.equal(f.state().receipts.length, 1);
  assert.deepEqual(f.state().outbox[battleId], finished); assert.equal(f.published.length, 1);
});

test('world trophies belong to their winning heroes and can each be claimed once', async () => {
  const f = fixture('bot');
  const battle = f.state().battles[battleId].data;
  battle.encounter = { worldId: 'forest', cellId: '1:2', kind: 'wolf', characterId: winnerId,
    participantIds: [winnerId, loserId] };
  battle.fighters.push({ ...structuredClone(battle.fighters[0]), id: loserId, characterId: loserId });
  f.inventory.tryReceiveCargo = async () => ({ received: false, reason: 'full' });
  const granted: string[] = [];
  f.inventory.receiveInTransaction = async (id, items) => {
    granted.push(...items.map(item => `${id}:${item.itemId}`));
    return { ownerId: id, inventories: [], items: [] };
  };
  const result = await f.service.command(battleId, f.command());
  assert.deepEqual(result.rewards?.map(entry => entry.characterId), [winnerId, loserId].sort());
  assert.deepEqual(result.encounter?.pendingTrophyCharacterIds, [winnerId, loserId].sort());
  await assert.rejects(f.service.claimTrophy(battleId, 'spectator'));
  await Promise.all([f.service.claimTrophy(battleId, winnerId), f.service.claimTrophy(battleId, winnerId)]);
  assert.deepEqual(f.state().battles[battleId].data.encounter?.pendingTrophyCharacterIds, [loserId]);
  await f.service.claimTrophy(battleId, loserId);
  assert.deepEqual(granted, [winnerId, loserId].flatMap(id => [`${id}:wolf-fur`, `${id}:wolf-fang`]));
  assert.deepEqual(f.state().battles[battleId].data.encounter?.pendingTrophyCharacterIds, []);
  assert.equal(f.state().battles[battleId].data.version, 3);
});

test('one pending trophy on an existing solo encounter remains claimable by its original hero', async () => {
  const f = fixture('bot');
  const battle = f.state().battles[battleId].data;
  battle.status = 'finished';
  battle.encounter = { worldId: 'forest', cellId: '1:2', kind: 'wolf', characterId: winnerId, pendingLoot: true };
  let granted = 0;
  f.inventory.receiveInTransaction = async (id) => {
    granted++;
    return { ownerId: id, inventories: [], items: [] };
  };
  await assert.rejects(f.service.claimTrophy(battleId, loserId));
  await f.service.claimTrophy(battleId, winnerId);
  await f.service.claimTrophy(battleId, winnerId);
  assert.equal(granted, 1);
});
