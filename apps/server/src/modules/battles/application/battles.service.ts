import { StateChanges } from '../../../shared/application/state-changes';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Optional, NotFoundException } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { worldSpecies, ArenaChallenge, Battle, BattleFrame, DEFAULT_TURN_SECONDS, applyAction, battleBelt, characterFighter, commandSchema, createBattleSchema, expireMatchedTurn, joinBattle, joinBattleSchema, newBattle, pendingWorldTrophies, runNpcTurns, startBattle } from '@game/core';
import { z } from 'zod';
import type { Content, MapBattleEncounter } from '@game/core';
import { TransactionContext, UnitOfWork } from '../../../shared/application/unit-of-work';
import { CharactersService } from '../../characters/application/characters.service';
import { ContentService } from '../../content/application/content.service';
import { RewardsService } from '../../rewards/application/rewards.service';
import { BattleHistoryService } from '../../battle-history/application/battle-history.service';
import { BattlesRepository } from '../ports/battles.repository';
import { BattlefieldService } from '../../battlefield/application/battlefield.service';
import { BattleEvents } from '../ports/battle-events';
import { InventoryService } from '../../inventory/application/inventory.service';
import { BattleRuntime } from '../ports/battle-runtime';
import { IdentityService } from '../../identity/application/identity.service';

function domainAction<T>(action: () => T): T {
  try { return action(); }
  catch (error) { throw new BadRequestException(error instanceof Error ? error.message : 'Недопустимое действие'); }
}

interface MapBattleStart {
  id: string;
  heroId: string;
  participants: string[];
  name: string;
  minimumLevel: number;
  canStart: boolean;
  encounter: MapBattleEncounter;
  waves: string[];
}

@Injectable()
export class BattlesService {
  constructor(
    @Inject(UnitOfWork) private readonly transactions: UnitOfWork,
    @Inject(BattlesRepository) private readonly repository: BattlesRepository,
    @Inject(CharactersService) private readonly characters: CharactersService,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(RewardsService) private readonly rewards: RewardsService,
    @Inject(BattleHistoryService) private readonly history: BattleHistoryService,
    @Inject(BattleEvents) private readonly events: BattleEvents,
    @Inject(BattlefieldService) private readonly battlefield: BattlefieldService,
    @Inject(InventoryService) private readonly inventory: InventoryService,
    @Inject(BattleRuntime) private readonly runtime: BattleRuntime,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Optional() @Inject(StateChanges) private readonly changes?: StateChanges,
  ) {}

  encounters(worldId: string, context?: TransactionContext) { return this.repository.encounters(worldId, context); }

  async worldHealth(worldId: string, characterId: string, context?: TransactionContext) {
    const last = await this.repository.lastWorldHealth(worldId, characterId, context);
    if (!last || last.rested) return 10000;
    return last.hp <= 0 ? 2500 : Math.max(1, Math.min(10000, Math.round(last.hp * 10000 / last.maxHp)));
  }

  async markWorldRested(worldId: string, characterId: string, context: TransactionContext) {
    const previous = await this.repository.lastWorldHealth(worldId, characterId, context);
    if (!previous || previous.rested || previous.hp >= previous.maxHp) return;
    const row = await this.repository.lock(previous.id, context);
    const encounter = row?.battle.encounter;
    if (!row || !encounter || encounter.restedCharacterIds?.includes(characterId)) return;
    (encounter.restedCharacterIds ??= []).push(characterId);
    row.battle.version = row.version + 1;
    await this.repository.save(row.battle, context);
  }

  async encounter(encounter: NonNullable<Battle['encounter']>, context: TransactionContext) {
    await this.repository.lockMatchmaking(context);
    const previous = await this.encounters(encounter.worldId, context);
    const existing = previous.find(row => row.cellId === encounter.cellId && row.kind === encounter.kind);
    const selected = encounter.participantIds ?? [encounter.characterId];
    if (existing) {
      if (existing.participantIds.length !== selected.length || selected.some(id => !existing.participantIds.includes(id)))
        throw new ConflictException('Эта встреча уже началась с другим составом');
      return existing.id;
    }
    if (previous.some(row => row.active)) throw new ConflictException('Отряд уже в бою');
    const content = await this.content.get(true);
    const hero = await this.characters.get(encounter.characterId, content, context);
    const battle = newBattle(randomUUID(), worldSpecies[encounter.kind].name, 'bot', 'on-match', hero, content, {}, this.battlefield);
    battle.encounter = { ...encounter, order: previous.length + 1 };
    for (const id of selected) {
      if (id !== hero.id) battle.fighters.push(characterFighter(await this.characters.get(id, content, context), 0, content));
    }
    battle.log = [];
    await this.prepareStart(battle, context);
    await this.persistStartedEncounter(battle, content, context);
    return battle.id;
  }

  async enterMapBattle(input: MapBattleStart, context: TransactionContext) {
    await this.repository.lockMatchmaking(context);
    const sameLocation = (battle: Battle, heroId: string) => battle.mapEncounter?.mapId === input.encounter.mapId
      && battle.mapEncounter.locationId === input.encounter.locationId && battle.fighters.some(fighter => fighter.characterId === heroId);
    const receipt = await this.repository.lock(input.id, context);
    if (receipt) {
      if (!sameLocation(receipt.battle, input.heroId)) throw new ConflictException('ID операции занят другим боем');
      return input.id;
    }
    const arena = await this.repository.arenaState(input.heroId, context);
    if (arena.activeBattleId) {
      const active = await this.repository.lock(arena.activeBattleId, context);
      if (active && sameLocation(active.battle, input.heroId)) return active.battle.id;
      throw new ConflictException('Герой уже участвует в другом бою');
    }
    if (!input.canStart) throw new ForbiddenException('Бой отряда начинает лидер');
    const content = await this.content.get(true);
    const hero = await this.characters.get(input.heroId, content, context);
    const battle = newBattle(input.id, input.name, 'dungeon', 'on-match', hero, content, {}, this.battlefield);
    battle.mapEncounter = input.encounter;
    battle.log = [];
    for (const id of input.participants) {
      if (id !== hero.id) battle.fighters.push(characterFighter(await this.characters.get(id, content, context), 0, content));
    }
    await this.prepareStart(battle, context, input);
    await this.persistStartedEncounter(battle, content, context);
    context.afterCommit?.(() => this.events.publish(battle));
    return battle.id;
  }

  private async persistStartedEncounter(battle: Battle, content: Content, context: TransactionContext) {
    runNpcTurns(battle, this.battlefield);
    if (battle.status === 'active') battle.turnDeadlineAt = this.runtime.now() + DEFAULT_TURN_SECONDS * 1000;
    await this.repository.create(battle, context);
    if (battle.status === 'finished') {
      await this.rewards.award(battle, content, context);
      await this.repository.save(battle, context);
      await this.history.stage(battle, context);
    }
  }

  async claimTrophy(id: string, characterId: string) {
    const { battle, changed } = await this.transactions.run(async context => {
      const row = await this.repository.lock(id, context);
      const encounter = row?.battle.encounter;
      if (!row || !encounter || !(encounter.participantIds ?? [encounter.characterId]).includes(characterId)) throw new ForbiddenException();
      const pending = pendingWorldTrophies(encounter);
      if (!pending.includes(characterId)) return { battle: row.battle, changed: false };
      const loot = worldSpecies[encounter.kind].loot.map(itemId => ({ itemId, quantity: 1 }));
      await this.inventory.receiveInTransaction(characterId, loot, await this.content.get(), context);
      encounter.pendingTrophyCharacterIds = pending.filter(id => id !== characterId);
      delete encounter.pendingLoot;
      row.battle.version = row.version + 1;
      await this.repository.save(row.battle, context);
      this.changes?.publish({ topics: ['world'], characterIds: [characterId] }, context);
      return { battle: row.battle, changed: true };
    });
    if (changed) this.events.publish(battle);
    return battle;
  }

  async list() { return this.repository.list(await this.identity.onlineCharacterIds()); }
  async get(id: string) {
    const battle = await this.repository.find(id);
    if (!battle) throw new NotFoundException('Бой не найден');
    return battle;
  }

  async create(body: unknown) {
    const input = createBattleSchema.parse(body);
    const content = await this.content.get(true);
    const character = await this.characters.get(input.characterId, content);
    const battle = domainAction(() => newBattle(randomUUID(), input.name, input.kind, input.rule, character, content, input.battlefield, this.battlefield));
    await this.repository.create(battle);
    this.events.publish(battle);
    this.changes?.publish({ topics: ['rooms'] });
    return battle;
  }

  async cancelRoom(id: string, body: unknown) {
    const { characterId } = z.object({ characterId: z.string().uuid() }).strict().parse(body);
    await this.transactions.run(async context => {
      await this.repository.lockMatchmaking(context);
      const row = await this.repository.lock(id, context);
      if (!row) return; // A retry after a committed cancellation is safe.
      if (row.battle.fighters[0]?.characterId !== characterId) throw new ForbiddenException('Отменить комнату может только её создатель');
      if (row.battle.status !== 'waiting') throw new ConflictException('Бой уже начался. Отменить комнату нельзя');
      const participant = row.battle.fighters[0]!.characterId!;
      const arena = await this.repository.arenaState(participant, context);
      this.changes?.publish({ topics: ['arena'], characterIds: [participant, ...arena.incoming.map(offer => offer.challengerId)] }, context);
      await this.repository.removeRoom(id, context);
      context.afterCommit?.(() => this.events.removed(id));
      this.changes?.publish({ topics: ['rooms'] }, context);
    });
  }

  private async mutate(id: string, expected: number | undefined, change: (battle: Battle, context: TransactionContext, checkpoint: (battle: Battle) => void) => void | Promise<void>, guard?: (battle: Battle) => boolean, matchmaking = false) {
    const result = await this.transactions.run(async context => {
      if (matchmaking) await this.repository.lockMatchmaking(context);
      const row = await this.repository.lock(id, context);
      if (!row) throw new NotFoundException('Бой не найден');
      if (expected !== undefined && expected !== row.version) throw new ConflictException('Состояние изменилось. Повторите действие.');
      const state = row.battle;
      if (guard && !guard(state)) return { battle: state, changed: false };
      const wasFinished = state.status === 'finished';
      const previousTurn = state.turn;
      const previousActiveId = state.activeId;
      const previousStatus = state.status;
      state.effectResults = [];
      state.damageResults = [];
      state.boardMoves = [];
      state.playback = [];
      const frames: BattleFrame[] = [];
      let recordedMoves = 0;
      const checkpoint = (source = state) => {
        const { board, fighters, activeId, turn, phase, status, usedSkill, pendingMatch, directMatches, matchedElements, skillChoices, boardMoves, log, wave, winner } = source;
        frames.push(structuredClone({ board, fighters, activeId, turn, phase, status, usedSkill, pendingMatch, ...(directMatches ? { directMatches } : {}), matchedElements, skillChoices, boardMoves: boardMoves?.slice(recordedMoves), log, wave, winner }));
        recordedMoves = boardMoves?.length ?? 0;
      };
      await change(state, context, checkpoint);
      checkpoint();
      domainAction(() => runNpcTurns(state, this.battlefield, checkpoint));
      state.playback = frames;
      if (state.status !== 'active') delete state.turnDeadlineAt;
      else if (previousTurn !== state.turn || previousActiveId !== state.activeId || previousStatus !== 'active' || !state.turnDeadlineAt) {
        state.turnDeadlineAt = this.runtime.now() + (state.turnDurationSeconds ?? DEFAULT_TURN_SECONDS) * 1000;
      }
      const finished = !wasFinished && state.status === 'finished';
      if (finished) await this.rewards.award(state, await this.content.get(), context);
      state.version = row.version + 1;
      await this.repository.save(state, context);
      if (finished) await this.history.stage(state, context);
      if (finished && state.encounter) this.changes?.publish({ topics: ['world'], characterIds: state.encounter.partyCharacterIds ?? [state.encounter.characterId] }, context);
      if (previousStatus !== state.status || previousStatus === 'waiting' || state.fighters.some(fighter => fighter.surrendered)) {
        this.changes?.publish({ topics: ['rooms'] }, context);
        this.changes?.publish({ topics: ['arena'], characterIds: state.fighters.filter(fighter => !fighter.npc).map(fighter => fighter.id) }, context);
      }
      return { battle: state, changed: true };
    });
    if (result.changed) this.events.publish(result.battle);
    return result.battle;
  }

  async join(id: string, body: unknown) {
    const input = joinBattleSchema.parse(body);
    const content = await this.content.get();
    const character = await this.characters.get(input.characterId, content);
    return this.mutate(id, undefined, state => {
      if (state.kind === 'duel') throw new BadRequestException('Отправьте вызов владельцу комнаты');
      domainAction(() => joinBattle(state, character, input.team));
    });
  }

  start(id: string, body: unknown) {
    const { characterId, version } = z.object({ characterId: z.string().uuid(), version: z.number().int().nonnegative() }).strict().parse(body);
    return this.mutate(id, version, async (state, context) => {
      if (!state.fighters.some(fighter => fighter.characterId === characterId)) throw new BadRequestException('Выберите участника боя');
      if (state.status !== 'waiting') throw new BadRequestException('Бой уже начался');
      if (state.kind === 'duel') throw new BadRequestException('Дуэль начинается после принятия вызова');
      await this.prepareStart(state, context);
    }, undefined, true);
  }

  private async prepareStart(state: Battle, context: TransactionContext, mapBattle?: MapBattleStart) {
    state.combatVersion = 1; state.rule = 'on-match'; state.skillChoices = []; state.matchedElements = [];
    state.content = await this.content.get(true);
    if (mapBattle) {
      const { waves, encounter } = mapBattle;
      if (waves.some(id => !state.content.enemies.some(enemy => enemy.id === id))) throw new BadRequestException('Противник локации не настроен');
      const bossMultiplier = encounter.kind === 'world-boss' ? 1 + (state.fighters.length - 1) * .35 : 1;
      state.content = { ...state.content, balance: { ...state.content.balance, dungeonWaves: [...waves] },
        enemies: state.content.enemies.map(enemy => enemy.id === encounter.key && bossMultiplier > 1
          ? { ...enemy, stats: { ...enemy.stats, maxHp: Math.round(enemy.stats.maxHp * bossMultiplier) } } : enemy) };
    }
    if (state.content.modifierRulesVersion === 1) state.attributeRngState = randomInt(0, 4294967296);
    state.effectsVersion = state.content.effectsVersion;
    if (state.effectsVersion === 1) state.effectSequence = 0;
    state.totalWaves = state.kind === 'dungeon' ? state.content.balance.dungeonWaves.length : 1;
    for (const fighter of [...state.fighters].filter(f => !f.npc).sort((a, b) => a.id.localeCompare(b.id))) {
      const character = await this.characters.get(fighter.id, state.content, context, true);
      if (mapBattle && character.level < mapBattle.minimumLevel) throw new ForbiddenException(`${character.name}: нужен уровень ${mapBattle.minimumLevel}`);
      if (await this.repository.hasActiveCharacter(character.id, context)) throw new ConflictException(`${character.name} уже участвует в активном бою`);
      const items = await this.inventory.state(character.id, state.content, context);
      const primary = items.inventories.find(inventory => inventory.primary);
      const current = characterFighter(character, fighter.team, state.content);
      if (state.encounter) {
        const health = await this.worldHealth(state.encounter.worldId, character.id, context);
        current.hp = Math.max(1, Math.round(current.stats.maxHp * health / 10000));
      }
      current.equipment = structuredClone(items.items.filter(item => item.equippedSlot));
      current.backpack = structuredClone(items.items.filter(item => primary && item.inventoryId === primary.id && !item.equippedSlot));
      current.inventory = battleBelt(current.backpack.map(item => ({ itemId: item.itemId, quantity: item.quantity, instanceId: item.id, effects: item.effects })), state.content);
      state.fighters[state.fighters.findIndex(f => f.id === fighter.id)] = current;
    }
    state.turnDurationSeconds = DEFAULT_TURN_SECONDS;
    domainAction(() => startBattle(state, () => this.runtime.random()));
    const participants = state.fighters.filter(f => !f.npc).map(f => f.id);
    const affected = new Set(participants);
    for (const participant of participants) {
      const arena = await this.repository.arenaState(participant, context);
      for (const offer of [...arena.incoming, ...arena.outgoing]) { affected.add(offer.challengerId); affected.add(offer.recipientId); }
    }
    await this.repository.cancelChallenges(participants, context);
    this.changes?.publish({ topics: ['arena'], characterIds: [...affected] }, context);
  }

  async arenaState(characterId: string) {
    return this.transactions.run(async context => {
      await this.repository.lockMatchmaking(context);
      return this.repository.arenaState(characterId, context);
    });
  }

  async challenge(id: string, body: unknown) {
    const { characterId } = z.object({ characterId: z.string().uuid() }).strict().parse(body);
    return this.transactions.run(async context => {
      await this.repository.lockMatchmaking(context);
      const row = await this.repository.lock(id, context);
      if (!row) throw new NotFoundException('Комната не найдена');
      const room = row.battle;
      if (room.kind !== 'duel' || room.status !== 'waiting') throw new ConflictException('Комната недоступна для вызова');
      const host = room.fighters[0];
      if (!host?.characterId || host.characterId === characterId) throw new BadRequestException('Нельзя вызвать самого себя');
      for (const participant of [host.characterId, characterId]) {
        if (await this.repository.hasActiveCharacter(participant, context)) throw new ConflictException('Участник уже находится в бою');
      }
      const existing = await this.repository.pendingChallenge(id, characterId, context);
      if (existing) return existing;
      const character = await this.characters.get(characterId, await this.content.get(), context);
      const offer: ArenaChallenge = { id: randomUUID(), battleId: id, roomName: room.name,
        challengerId: characterId, challengerName: character.name, recipientId: host.characterId,
        recipientName: host.name, status: 'pending', createdAt: new Date(this.runtime.now()).toISOString() };
      await this.repository.saveChallenge(offer, context);
      this.changes?.publish({ topics: ['arena'], characterIds: [offer.challengerId, offer.recipientId] }, context);
      return offer;
    });
  }

  async acceptChallenge(id: string, challengeId: string, body: unknown) {
    const { characterId } = z.object({ characterId: z.string().uuid() }).strict().parse(body);
    return this.mutate(id, undefined, async (state, context) => {
      const offer = await this.requireChallenge(id, challengeId, context);
      if (offer.recipientId !== characterId) throw new ForbiddenException('Принять вызов может только владелец комнаты');
      if (offer.status !== 'pending') throw new ConflictException('Предложение уже сброшено или обработано');
      if (state.kind !== 'duel' || state.status !== 'waiting' || state.fighters[0]?.characterId !== characterId) {
        throw new ConflictException('Комната недоступна для вызова');
      }
      const challenger = await this.characters.get(offer.challengerId, await this.content.get(), context);
      domainAction(() => joinBattle(state, challenger, 1));
      await this.repository.saveChallenge({ ...offer, status: 'accepted' }, context);
      await this.prepareStart(state, context);
    }, undefined, true);
  }

  async dismissChallenge(id: string, challengeId: string, body: unknown) {
    const { characterId } = z.object({ characterId: z.string().uuid() }).strict().parse(body);
    return this.transactions.run(async context => {
      await this.repository.lockMatchmaking(context);
      const offer = await this.requireChallenge(id, challengeId, context);
      if (offer.recipientId !== characterId && offer.challengerId !== characterId) throw new ForbiddenException('Это чужой вызов');
      if (offer.status === 'pending') await this.repository.saveChallenge({ ...offer,
        status: offer.recipientId === characterId ? 'declined' : 'cancelled' }, context);
      this.changes?.publish({ topics: ['arena'], characterIds: [offer.challengerId, offer.recipientId] }, context);
    });
  }

  private async requireChallenge(id: string, challengeId: string, context: TransactionContext) {
    const offer = await this.repository.challenge(challengeId, context);
    if (!offer || offer.battleId !== id) throw new NotFoundException('Вызов не найден');
    return offer;
  }

  command(id: string, body: unknown) {
    const { characterId, version, action } = commandSchema.parse(body);
    return this.mutate(id, version, async (state, context, checkpoint) => {
      const actor = state.fighters.find(fighter => fighter.characterId === characterId && !fighter.npc);
      if (!actor) throw new BadRequestException('Выберите участника боя');
      // Surrender is available outside one's turn, including after a deadline.
      if (action.type !== 'surrender' && this.isExpired(state)) {
        domainAction(() => expireMatchedTurn(state, checkpoint));
        return;
      }
      const bottle = action.type === 'item' ? actor.inventory.find(stack => stack.itemId === action.itemId && stack.quantity > 0 && (!action.instanceId || stack.instanceId === action.instanceId)) : undefined;
      domainAction(() => applyAction(state, characterId, action, Math.random, this.battlefield, checkpoint));
      if (bottle) await this.inventory.consumeBattleItem(characterId, bottle, state.content, context);
    });
  }

  private isExpired(battle: Battle) {
    return battle.status === 'active' && battle.turnDeadlineAt !== undefined && battle.turnDeadlineAt <= this.runtime.now();
  }

  async expireTurns() {
    const ids = await this.repository.expired(this.runtime.now(), 50);
    const results = await Promise.allSettled(ids.map(id => this.mutate(id, undefined,
      (state, _context, checkpoint) => domainAction(() => expireMatchedTurn(state, checkpoint)), state => this.isExpired(state))));
    const errors = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (errors.length) throw new AggregateError(errors.map(result => result.reason), 'Ошибки таймеров боя');
  }
}
