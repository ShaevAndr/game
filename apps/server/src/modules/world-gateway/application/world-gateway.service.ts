import { BattlesService } from '../../battles/application/battles.service';
import type { ExpeditionDestination, WorldExpeditionView } from '@game/core';
import { StateChanges } from '../../../shared/application/state-changes';
import { ConflictException, ForbiddenException, HttpException, Inject, Injectable, Logger, Optional, NotFoundException, ServiceUnavailableException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { canonicalJson, normalizedWorldCommandSchema, publicWorldEncounterSchema, publicWorldStartSchema, worldIdSchema, type AccountSession, type Party, type WorldIdentity, cargoOfferSchema, waterFillingRecipe } from '@game/core';
import { UnitOfWork } from '../../../shared/application/unit-of-work';
import { PartiesService } from '../../parties/application/parties.service';
import { InventoryService } from '../../inventory/application/inventory.service';
import { ContentService } from '../../content/application/content.service';
import { CharactersService } from '../../characters/application/characters.service';
import { WorldJournalService, worldPartySnapshot, type WorldJournalEntry } from '../../world-journal/application/world-journal.service';
import { WorldCargoService } from '../../world-cargo/application/world-cargo.service';
import { WorldRemote } from '../ports/world-remote';

const hash = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
const identity = (party: Party, session: AccountSession): WorldIdentity => {
  const member = party.members.find(member => member.playerId === session.account.id)!;
  return { playerId: member.playerId, characterId: member.characterId, membershipId: member.membershipId, partyId: party.id };
};
@Injectable()
export class WorldGatewayService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorldGatewayService.name);
  private timer?: ReturnType<typeof setInterval>;
  private readonly drains = new Map<string, Promise<void>>();
  private tick?: Promise<void>;
  private recoveryAfter?: string;
  private stopping = false;
  constructor(@Inject(UnitOfWork) private readonly transactions: UnitOfWork,
    @Inject(PartiesService) private readonly parties: PartiesService, @Inject(InventoryService) private readonly inventory: InventoryService,
    @Inject(ContentService) private readonly content: ContentService, @Inject(CharactersService) private readonly characters: CharactersService,
    @Inject(WorldJournalService) private readonly journal: WorldJournalService, @Inject(WorldRemote) private readonly remote: WorldRemote, @Inject(WorldCargoService) private readonly cargo: WorldCargoService,
    @Inject(BattlesService) private readonly battles: BattlesService,
    @Optional() @Inject(StateChanges) private readonly changes?: StateChanges) {}
  private enabled() {
    if (this.stopping) throw new ServiceUnavailableException('Сервер завершает работу');
    if (!this.remote.enabled()) throw new ServiceUnavailableException('Сервис мира не настроен');
  }
  private matching(entry: WorldJournalEntry | null, signature: string) {
    if (entry && entry.signature !== signature) throw new ConflictException('ID операции уже использован с другими параметрами');
    return entry;
  }
  async current(session: AccountSession) {
    return this.transactions.run(async context => {
      const party = await this.parties.worldParty(session, context);
      const registration = party ? await this.journal.active(party.id, context) : null;
      return { worldId: registration?.id ?? null, state: registration?.state ?? null,
        ...(registration?.locationId ? { locationId: registration.locationId } : {}) };
    });
  }
  async start(session: AccountSession, raw: unknown) {
    const admission = await this.admitStart(session, publicWorldStartSchema.parse(raw));
    if ('worldId' in admission) throw new ConflictException('У группы уже есть экспедиция');
    return this.resolve(admission);
  }
  async enterDestination(session: AccountSession, operationId: string, destination: ExpeditionDestination) {
    const admission = await this.admitStart(session, { worldId: operationId, operationId }, destination);
    if ('worldId' in admission) return admission.worldId;
    await this.resolve(admission);
    return admission.delivery.worldId;
  }
  private async admitStart(session: AccountSession, request: { worldId: string; operationId: string }, destination?: ExpeditionDestination): Promise<WorldJournalEntry | { worldId: string }> {
    this.enabled(); const playerId = session.account.id;
    const signature = hash({ kind: 'start', playerId, ...request, ...(destination ? { destination } : {}) });
    return this.transactions.run(async context => {
      let existing = this.matching(await this.journal.operation(request.worldId, playerId, request.operationId, context), signature);
      if (existing) return existing;
      const party = await this.parties.worldAccess(session, context, true);
      existing = this.matching(await this.journal.operation(request.worldId, playerId, request.operationId, context), signature);
      if (existing) return existing;
      const active = await this.journal.active(party.id, context);
      if (active && destination && active.locationId === destination.id && active.state === 'active') return { worldId: active.id };
      if (party.leaderPlayerId !== playerId) throw new ForbiddenException('Создать экспедицию может только лидер');
      if (active) throw new ConflictException('Сначала завершите текущую экспедицию');
      if (!await this.journal.create(request.worldId, party.id, context, destination?.id)) throw new ConflictException('Этот ID экспедиции занят');
      return this.journal.append(request.worldId, { kind: 'start', operationId: request.operationId, actor: identity(party, session),
        party: worldPartySnapshot(party), ...(destination ? { destination } : {}) },
        playerId, request.operationId, signature, context);
    });
  }
  async execute(session: AccountSession, worldId: string, raw: unknown) {
    this.enabled(); worldId = worldIdSchema.parse(worldId);
    const command = normalizedWorldCommandSchema.parse(raw), playerId = session.account.id;
    const { action } = command;
    const recipeId = action.type === 'build' || action.type === 'camp' || action.type === 'supply'
      ? action.recipeId : action.type === 'fill' ? waterFillingRecipe.id : undefined;
    const signature = hash({ kind: 'action', worldId, playerId, command });
    const content = action.type === 'harvest' || recipeId ? await this.content.get(true) : undefined;
    const entry = await this.transactions.run(async context => {
      let existing = this.matching(await this.journal.operation(worldId, playerId, command.operationId, context), signature);
      if (existing) return existing;
      const party = await this.parties.worldAccess(session, context);
      const registration = await this.journal.registration(worldId, context);
      existing = this.matching(await this.journal.operation(worldId, playerId, command.operationId, context), signature);
      if (existing) return existing;
      if (!registration || registration.partyId !== party.id) throw new ForbiddenException('Нет доступа к экспедиции этой группы');
      if (registration.state !== 'active') throw new ConflictException('Экспедиция завершается или уже закрыта');
      if (action.type !== 'collect' && (await this.battles.encounters(worldId, context)).some(row => row.active))
        throw new ConflictException('Сначала завершите бой экспедиции');
      if (action.type !== 'harvest' && !recipeId && action.type !== 'rest' && action.type !== 'open-treasure'
        && action.type !== 'collect' && party.leaderPlayerId !== playerId) throw new ForbiddenException('Отрядом управляет лидер');
      const actor = identity(party, session), admissionId = randomUUID();
      const tool = action.type === 'harvest'
        ? await this.inventory.reserveWorldTool(actor.characterId, action.toolInstanceId, admissionId, worldId, content!, context) : undefined;
      const permit = recipeId ? await this.inventory.reserveWorldRecipe(actor.characterId, recipeId, worldId, content!, context) : undefined;
      return this.journal.append(worldId, { kind: 'action', party: worldPartySnapshot(party), request: { actor, command,
        ...(tool ? { tool } : {}), ...(permit ? action.type === 'fill' ? { fill: permit } : action.type === 'build' ? { build: permit } : { provisions: permit } : {}),
        ...(action.type === 'move' || action.type === 'idle' ? { movement: { usedAt: Date.now() } } : {}) } },
        playerId, command.operationId, signature, context, admissionId);
    });
    return this.resolve(entry);
  }
  private async resolve(entry: WorldJournalEntry) {
    if (!entry.result) await this.drain(entry.delivery.worldId);
    const current = await this.transactions.run(context => this.journal.operation(entry.delivery.worldId, entry.playerId!, entry.operationId!, context));
    if (!current?.result) throw new ServiceUnavailableException({ code: 'WORLD_PENDING', message: 'Результат команды пока неизвестен. Повторите с тем же ID операции', operationId: entry.operationId });
    if (current.result.status >= 400) throw new HttpException(current.result.body, current.result.status);
    return current.result.body;
  }
  async operation(session: AccountSession, worldId: string, operationId: string) {
    worldId = worldIdSchema.parse(worldId); operationId = worldIdSchema.parse(operationId);
    const entry = await this.transactions.run(context => this.journal.operation(worldId, session.account.id, operationId, context));
    if (!entry) throw new NotFoundException('Операция не найдена');
    return { state: entry.result ? 'complete' : 'pending', result: entry.result };
  }
  async get(session: AccountSession, worldId: string) {
    this.enabled(); worldId = worldIdSchema.parse(worldId);
    const access = () => this.transactions.run(async context => {
      const party = await this.parties.worldAccess(session, context), registration = await this.journal.registration(worldId, context);
      if (!registration || registration.partyId !== party.id) throw new ForbiddenException('Нет доступа к экспедиции этой группы');
      return identity(party, session);
    });
    await access(); await this.drain(worldId);
    const actor = await access();
    const snapshot = await this.remote.read(worldId, actor) as WorldExpeditionView;
    const [encounters, healthBps] = await Promise.all([this.battles.encounters(worldId), this.battles.worldHealth(worldId, actor.characterId)]);
    return { ...snapshot, encounters, healthBps, dayClock: { startedAt: snapshot.dayStartedAt ?? 0, serverTime: Date.now() } };
  }
  async encounter(session: AccountSession, worldId: string, raw: unknown) {
    const { kind, revision, partyRevision, participantIds } = publicWorldEncounterSchema.parse(raw);
    worldId = worldIdSchema.parse(worldId);
    const before = await this.transactions.run(context => this.journal.registration(worldId, context));
    const view = await this.get(session, worldId);
    return this.transactions.run(async context => {
      const party = await this.parties.worldAccess(session, context);
      const current = await this.journal.registration(worldId, context);
      if (!current || current.partyId !== party.id || party.leaderPlayerId !== session.account.id) throw new ForbiddenException('Бой начинает лидер');
      if (current.state !== 'active' || current.sequence !== before?.sequence || view.revision !== revision || (await this.journal.pending(worldId)).length)
        throw new ConflictException('Участок изменился, обновите мир');
      if (!view.location?.monsters?.some(m => m.kind === kind && m.contact)) throw new ConflictException('Подойдите ближе к противнику');
      if (partyRevision !== undefined && (partyRevision !== party.revision || partyRevision !== view.partyRevision))
        throw new ConflictException('Состав группы изменился. Выберите участников заново');
      const characterId = identity(party, session).characterId;
      const selected = participantIds ?? [characterId];
      const partyCharacterIds = party.members.map(member => member.characterId);
      if (!selected.includes(characterId) || selected.some(id => !partyCharacterIds.includes(id)))
        throw new ForbiddenException('Лидер и все выбранные герои должны состоять в экспедиции');
      const id = await this.battles.encounter({ worldId, cellId: view.location.cellId, kind,
        partyCharacterIds, characterId, participantIds: selected }, context);
      this.changes?.publish({ topics: ['world'], accountIds: party.members.map(m => m.playerId) }, context);
      return { id };
    });
  }
  async manifests(session: AccountSession, worldId: string, characterId: string) {
    this.enabled(); worldId = worldIdSchema.parse(worldId); characterId = worldIdSchema.parse(characterId);
    await this.characters.assertOwned(session.account.id, characterId);
    await this.drain(worldId);
    return this.remote.manifests(worldId, session.account.id, characterId);
  }
  async drain(worldId: string): Promise<void> {
    if (this.stopping) return;
    if (this.drains.has(worldId)) return this.drains.get(worldId)!;
    const work = this.deliverPending(worldId).finally(() => this.drains.delete(worldId));
    this.drains.set(worldId, work); return work;
  }
  private async deliverPending(worldId: string) {
    if (!this.remote.enabled()) return;
    for (const entry of await this.journal.pending(worldId)) {
      try {
        const result = await this.remote.deliver(entry.delivery);
        const payload = entry.delivery.payload;
        // Complete collection only after the canonical inventory import has committed.
        // The cargo receipt makes races with outbox delivery and lost replies harmless.
        if (payload.kind === 'action' && payload.request.command.action.type === 'collect' && result.status < 400 && 'outcome' in result.body) {
          const ids = result.body.outcome.manifestIds;
          if (ids.length) {
            const actor = payload.request.actor, manifests = await this.remote.manifests(worldId, actor.playerId, actor.characterId);
            if (!Array.isArray(manifests)) throw new Error('Неверный ответ с документами добычи');
            let delivery: NonNullable<typeof result.body.inventoryDelivery> = { status: 'imported' };
            for (const id of ids) {
              const manifest = manifests.find(value => value?.id === id);
              if (!manifest) throw new Error('Документ добычи пока недоступен');
              const offer = cargoOfferSchema.parse({ manifest, hash: hash(manifest) });
              if (offer.manifest.worldId !== worldId || offer.manifest.playerId !== actor.playerId || offer.manifest.characterId !== actor.characterId) throw new Error('Владелец документа добычи не совпадает');
              const imported = await this.cargo.accept(offer);
              if (imported.status === 'available') delivery = { status: 'available', reason: imported.reason };
            }
            result.body = { ...result.body, inventoryDelivery: delivery };
          }
        }
        const recipePermit = payload.kind === 'action' ? payload.request.build ?? payload.request.fill ?? payload.request.provisions : undefined;
        const content = recipePermit ? await this.content.get(true) : undefined;
        await this.transactions.run(async context => {
          await this.journal.registration(worldId, context);
          // Another process may already have completed this exact delivery.
          if (entry.playerId && entry.operationId && (await this.journal.operation(worldId, entry.playerId, entry.operationId, context))?.result) return;
          const payload = entry.delivery.payload;
          if (recipePermit)
            await this.inventory.finishWorldRecipe(recipePermit, result.status < 400 && 'outcome' in result.body && result.body.outcome.success, content!, context);
          if (payload.kind === 'action' && payload.request.tool)
            await this.inventory.releaseWorldTool(entry.delivery.id, payload.request.tool.ownerCharacterId, context);
          if (payload.kind === 'action' && payload.request.command.action.type === 'rest' && result.status < 400 && 'outcome' in result.body && result.body.outcome.success)
            await this.battles.markWorldRested(worldId, payload.request.actor.characterId, context);
          await this.journal.complete(entry, result, context);
          const party = payload.party;
          const accounts = new Set([...(party?.members.map(member => member.playerId) ?? []), ...(entry.playerId ? [entry.playerId] : [])]);
          if (payload.kind === 'action' && payload.request.command.action.type === 'idle') accounts.delete(payload.request.actor.playerId);
          if (accounts.size) this.changes?.publish({ topics: ['world'], accountIds: [...accounts] }, context);
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'World delivery failed';
        await this.journal.failure(entry.delivery.id, message);
        this.logger.warn(`World delivery ${entry.delivery.id} pending: ${message}`); break;
      }
    }
  }
  onModuleInit() {
    const run = () => {
      if (this.tick || this.stopping || !this.remote.enabled()) return;
      this.tick = this.recover().catch(error => this.logger.warn(`World recovery failed: ${(error as Error).message}`)).finally(() => { this.tick = undefined; });
    };
    this.timer = setInterval(run, 1000); this.timer.unref(); run();
  }
  private async recover() {
    const entries = await this.journal.pending(undefined, this.recoveryAfter);
    this.recoveryAfter = entries.length === 64 ? entries[entries.length - 1].delivery.worldId : undefined;
    const worlds = new Set(entries.map(entry => entry.delivery.worldId));
    for (const worldId of worlds) if (!this.stopping) await this.drain(worldId);
  }
  async onModuleDestroy() { this.stopping = true; if (this.timer) clearInterval(this.timer); await this.tick; await Promise.allSettled(this.drains.values()); }
}
