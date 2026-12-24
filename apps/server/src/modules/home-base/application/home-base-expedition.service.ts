import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  canonicalJson, homeBaseCanReach, homeBaseCollision, homeBaseCommandSchema, homeBaseExpeditionStep, homeBaseSeasonSchema,
  homeBaseSeasonalPlot, homeBaseView, worldBodyIntersects, worldMovementRules,
  type AccountSession, type HomeBaseExpeditionPose, type Party, type PartyMember, type WorldSolid,
} from '@game/core';
import { UnitOfWork, type TransactionContext } from '../../../shared/application/unit-of-work';
import { ContentService } from '../../content/application/content.service';
import { InventoryService } from '../../inventory/application/inventory.service';
import { PartiesService } from '../../parties/application/parties.service';
import { HomeBaseExpeditionRepository, type ExpeditionLocation, type ExpeditionSave } from '../ports/home-base-expedition.repository';
import { HomeBaseExpeditionLifecycleService } from './home-base-expedition-lifecycle.service';
import { HomeBaseService } from './home-base.service';

const uuid = z.string().uuid();
const operation = { operationId: uuid };
const memberOperation = { ...operation, membershipId: uuid };
const enterCommand = z.union([
  z.object({ ...operation, season: homeBaseSeasonSchema }).strict(),
  z.object({ ...operation, locationId: uuid }).strict(),
]);
const leaveCommand = z.object(memberOperation).strict();
const chestCommand = z.object({
  ...memberOperation, expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  instanceId: uuid, quantity: z.number().int().min(1).max(99999), direction: z.enum(['deposit', 'withdraw']),
}).strict();
const poseCommand = z.object({
  membershipId: uuid,
  position: z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict(),
  yaw: z.number().finite().min(-360).max(360),
}).strict();
const actionEnvelope = z.object({ membershipId: uuid }).passthrough();
const onlineMs = 10_000;
const collisionCacheLimit = 12;
const emptyVisit = { visit: null };
const sceneChanged = () => new ConflictException('Участок изменился. Обновите состояние и повторите действие.');
const cannotEnter = () => new ForbiddenException('Начать или завершить поход может только лидер группы');

@Injectable()
export class HomeBaseExpeditionService {
  private readonly collisionCache = new Map<string, { revision: number; solid: WorldSolid }>();

  constructor(
    @Inject(UnitOfWork) private readonly transactions: UnitOfWork,
    @Inject(HomeBaseExpeditionRepository) private readonly repository: HomeBaseExpeditionRepository,
    @Inject(HomeBaseExpeditionLifecycleService) private readonly lifecycle: HomeBaseExpeditionLifecycleService,
    @Inject(HomeBaseService) private readonly base: HomeBaseService,
    @Inject(PartiesService) private readonly parties: PartiesService,
    @Inject(ContentService) private readonly content: ContentService,
    @Inject(InventoryService) private readonly inventory: InventoryService,
  ) {}

  current(session: AccountSession) {
    return this.transactions.run(async context => {
      const party = await this.parties.worldParty(session, context);
      if (!party) return emptyVisit;
      const location = await this.repository.active(party.id, context);
      return location ? this.visit(party, this.member(party, session), location) : emptyVisit;
    });
  }

  saved(session: AccountSession) {
    const characterId = this.character(session);
    return this.transactions.run(async context => ({
      locations: (await this.repository.owned(characterId, context)).map(({ id, season, updatedAt }) => ({ locationId: id, season, updatedAt })),
    }));
  }

  async enter(session: AccountSession, body: unknown) {
    const { operationId, ...destination } = enterCommand.parse(body);
    const signature = canonicalJson({ type: 'enter', ...destination });
    const id = 'locationId' in destination ? destination.locationId : randomUUID();
    return this.transactions.run(async context => {
      const currentParty = await this.parties.worldParty(session, context);
      const receipt = await this.receipt(this.character(session), operationId, signature, context);
      if (receipt) {
        const existing = currentParty && await this.repository.active(currentParty.id, context);
        return currentParty && existing?.visitId === receipt.visitId
          ? this.visit(currentParty, this.member(currentParty, session), existing) : emptyVisit;
      }
      const party = currentParty ?? await this.parties.worldAccess(session, context, true);
      const member = this.member(party, session);
      const existing = await this.repository.active(party.id, context);
      if (party.leaderPlayerId !== member.playerId) throw cannotEnter();
      if (existing) throw new ConflictException('У группы уже есть открытый участок.');
      const visitId = randomUUID();
      const activity = { partyId: party.id, visitId, poses: {}, updatedAt: new Date() };
      let location: ExpeditionSave;
      if ('season' in destination) {
        const state = await this.base.createSeason(id, destination.season);
        location = { id, ownerCharacterId: member.characterId, season: destination.season, state, revision: state.revision, ...activity };
        await this.repository.create(location, context);
      } else {
        const saved = await this.repository.lock(id, context);
        if (!saved || saved.ownerCharacterId !== member.characterId) throw new NotFoundException('Сохранённый участок не найден');
        if (saved.partyId !== null) throw new ConflictException('Участок уже открыт.');
        location = { ...saved, ...activity };
        await this.repository.setVisit(location, context);
      }
      await this.repository.record(member.characterId, operationId, { signature, visitId, result: null }, context);
      return this.visit(party, member, location);
    });
  }

  leave(session: AccountSession, visitId: string, body: unknown) {
    const { operationId, membershipId } = leaveCommand.parse(body);
    const signature = canonicalJson({ type: 'leave', visitId, membershipId });
    return this.transactions.run(async context => {
      const actorId = this.character(session);
      const currentParty = await this.parties.worldParty(session, context);
      if (await this.receipt(actorId, operationId, signature, context)) return emptyVisit;
      const { party, member, location } = await this.admitted(currentParty, session, visitId, context);
      this.checkMembership(member, membershipId);
      if (party.leaderPlayerId !== member.playerId) throw cannotEnter();
      await this.lifecycle.close(location, context);
      await this.repository.record(actorId, operationId, { signature, visitId, result: null }, context);
      return emptyVisit;
    });
  }

  scene(session: AccountSession, visitId: string) {
    return this.withSave(session, visitId, (_, save) => this.base.sceneConfig(save.state.terrain, save.state));
  }

  state(session: AccountSession, visitId: string) {
    return this.withSave(session, visitId, (member, save) => this.view(member.characterId, save));
  }

  async action(session: AccountSession, visitId: string, body: unknown) {
    const { membershipId, ...input } = actionEnvelope.parse(body);
    const command = homeBaseCommandSchema.parse(input);
    const { operationId, expectedRevision, action } = command;
    const signature = canonicalJson({ type: 'action', visitId, membershipId, command });
    const content = await this.content.get(true);
    return this.withSave(session, visitId, async (member, save, context) => {
      this.checkMembership(member, membershipId);
      if (command.season !== save.season) throw new BadRequestException('Неверный сезон участка');
      if (await this.receipt(member.characterId, operationId, signature, context)) return this.view(member.characterId, save);
      if (save.state.revision !== expectedRevision) throw sceneChanged();
      const now = Date.now();
      const pose = this.pose(member, save);
      if (action.type === 'place' && action.kind !== 'herb' && Object.entries(save.poses).some(([id, other]) =>
        id !== member.membershipId && now - other.updatedAt < onlineMs &&
        worldBodyIntersects(other.position, action.position, homeBaseSeasonalPlot.blockSizeMeters))) {
        throw new BadRequestException('В выбранной клетке находится участник группы');
      }
      await this.base.applyAction(member.characterId, { ...action, player: pose.position }, save.state, save.state.terrain,
        now, content, context, { locationId: save.id, lastHitAt: pose.lastHitAt });
      if (action.type === 'hit') save.poses[membershipId] = { ...pose, lastHitAt: now };
      await this.repository.save({ ...save, updatedAt: new Date(now) }, context);
      await this.repository.record(member.characterId, operationId, { signature, visitId, result: null }, context);
      return this.view(member.characterId, save);
    });
  }

  position(session: AccountSession, visitId: string, body: unknown) {
    const command = poseCommand.parse(body);
    return this.transactions.run(async context => {
      const currentParty = await this.parties.worldParty(session, context);
      const { party, member, location } = await this.admitted(currentParty, session, visitId, context);
      this.checkMembership(member, command.membershipId);
      const previous = this.pose(member, location);
      const now = Date.now();
      const { position, yaw } = command;
      const moving = position.x !== previous.position.x || position.y !== previous.position.y || position.z !== previous.position.z;
      const elapsed = Math.min(1, Math.max(0, (now - (previous.updatedAt || now - 250)) / 1000));
      const scale = homeBaseSeasonalPlot.blockSizeMeters;
      const distance = Math.hypot(position.x - previous.position.x, position.z - previous.position.z) * scale;
      const credit = Math.min(worldMovementRules.speedMeters, (previous.walkCredit ?? .2) + worldMovementRules.speedMeters * elapsed);
      if (moving) {
        if (distance > credit || !homeBaseExpeditionStep(previous.position, position, elapsed, scale, await this.collision(location, context))) {
          return { ...this.visit(party, member, location), accepted: false };
        }
      }
      location.poses[member.membershipId] = { ...previous, position, yaw, updatedAt: now, walkCredit: credit - distance };
      await this.repository.setPoses(location.id, location.poses, context);
      return { ...this.visit(party, member, location), accepted: true };
    });
  }

  async chest(session: AccountSession, visitId: string, chestId: string) {
    const content = await this.content.get(true);
    return this.withSave(session, visitId, (member, save, context) => {
      this.assertChestReach(member, save, chestId);
      return this.inventory.readLocationChest(member.characterId, save.id, chestId, content, context);
    });
  }

  async moveChest(session: AccountSession, visitId: string, chestId: string, body: unknown) {
    const { operationId, membershipId, expectedRevision, ...move } = chestCommand.parse(body);
    const signature = canonicalJson({ type: 'chest', visitId, chestId, membershipId, expectedRevision, move });
    const content = await this.content.get(true);
    return this.withSave(session, visitId, async (member, save, context) => {
      this.checkMembership(member, membershipId);
      const receipt = await this.receipt(member.characterId, operationId, signature, context);
      if (receipt?.result) return receipt.result;
      if (save.state.revision !== expectedRevision) throw sceneChanged();
      this.assertChestReach(member, save, chestId);
      const result = await this.inventory.moveLocationChest(member.characterId, save.id, chestId, move, content, context);
      save.state.revision++;
      await this.repository.save({ ...save, updatedAt: new Date() }, context);
      await this.repository.record(member.characterId, operationId, { signature, visitId, result }, context);
      return result;
    });
  }

  private character(session: AccountSession) {
    if (!session.characterId) throw new BadRequestException('Выберите персонажа');
    return session.characterId;
  }

  private member(party: Party, session: AccountSession): PartyMember {
    const member = party.members.find(entry => entry.playerId === session.account.id && entry.characterId === session.characterId);
    if (!member) throw new ForbiddenException('Вы не участвуете в этом походе');
    return member;
  }

  private checkMembership(member: PartyMember, membershipId: string) {
    if (member.membershipId !== membershipId) throw new ForbiddenException('Ваше участие в группе изменилось');
  }

  private async admitted(party: Party | null, session: AccountSession, visitId: string, context: TransactionContext) {
    if (!party) throw new ForbiddenException('Вы не участвуете в этом походе');
    const location = await this.repository.active(party.id, context);
    if (!location || location.visitId !== visitId) throw new NotFoundException('Поход завершён или недоступен');
    return { party, member: this.member(party, session), location };
  }

  private withSave<T>(session: AccountSession, visitId: string,
    work: (member: PartyMember, save: ExpeditionSave, context: TransactionContext) => T | Promise<T>): Promise<T> {
    return this.transactions.run(async context => {
      const party = await this.parties.worldParty(session, context);
      const { member, location } = await this.admitted(party, session, visitId, context);
      return work(member, await this.load(location, context), context);
    });
  }

  private async load(location: ExpeditionLocation, context: TransactionContext) {
    const save = await this.repository.lock(location.id, context);
    if (!save) throw new NotFoundException('Участок недоступен');
    return save;
  }

  private async collision(location: ExpeditionLocation, context: TransactionContext) {
    let cached = this.collisionCache.get(location.id);
    if (cached?.revision !== location.revision) {
      const { state } = await this.load(location, context);
      cached = { revision: location.revision, solid: homeBaseCollision(state, state.terrain) };
    }
    this.collisionCache.delete(location.id);
    this.collisionCache.set(location.id, cached);
    if (this.collisionCache.size > collisionCacheLimit) {
      const oldest = this.collisionCache.keys().next().value;
      if (oldest !== undefined) this.collisionCache.delete(oldest);
    }
    return cached.solid;
  }

  private async receipt(characterId: string, operationId: string, signature: string, context: TransactionContext) {
    const receipt = await this.repository.operation(characterId, operationId, context);
    if (receipt && receipt.signature !== signature) throw new ConflictException('ID операции уже использован с другими параметрами');
    return receipt;
  }

  private pose(member: PartyMember, location: ExpeditionLocation): HomeBaseExpeditionPose {
    return location.poses[member.membershipId] ??
      { characterId: member.characterId, position: homeBaseSeasonalPlot.spawn, yaw: 0, updatedAt: 0 };
  }

  private visit(party: Party, member: PartyMember, location: ExpeditionLocation) {
    const now = Date.now();
    return { visit: {
      visitId: location.visitId!, locationId: location.id, season: location.season, leaderPlayerId: party.leaderPlayerId,
      membershipId: member.membershipId, revision: location.revision, players: party.members.map(entry => {
        const { position, yaw, updatedAt } = this.pose(entry, location);
        return { membershipId: entry.membershipId, characterId: entry.characterId, name: entry.characterName, position, yaw, online: now - updatedAt < onlineMs };
      }),
    } };
  }

  private view(characterId: string, save: ExpeditionSave) {
    const snapshot = homeBaseView(save.state, Date.now(), save.state.terrain);
    return { ...snapshot, drops: snapshot.drops.filter(drop => drop.ownerCharacterId === characterId) };
  }

  private assertChestReach(member: PartyMember, save: ExpeditionSave, chestId: string) {
    const chest = save.state.objects.find(object => object.kind === 'chest' && object.inventoryId === chestId);
    if (!chest) throw new NotFoundException('Сундук не найден');
    if (!homeBaseCanReach(save.state, save.state.terrain, this.pose(member, save).position, chest.position)) {
      throw new BadRequestException('Подойдите ближе к сундуку');
    }
  }

}
