import { Inject, Injectable } from '@nestjs/common';
import type { Party } from '@game/core';
import type { TransactionContext } from '../../../shared/application/unit-of-work';
import { HomeBaseExpeditionRepository, type ExpeditionLocation } from '../ports/home-base-expedition.repository';

@Injectable()
export class HomeBaseExpeditionLifecycleService {
  constructor(@Inject(HomeBaseExpeditionRepository) private readonly repository: HomeBaseExpeditionRepository) {}

  /** Called while the party lock is held, after the new roster is persisted. */
  async partyChanged(partyId: string, party: Party | null, context: TransactionContext) {
    const location = await this.repository.active(partyId, context);
    if (!location) return;
    if (!party) {
      await this.close(location, context);
      return;
    }
    const owner = party.members.find(member => member.playerId === party.leaderPlayerId)!;
    const poses = Object.fromEntries(party.members.flatMap(member => {
      const pose = location.poses[member.membershipId];
      return pose?.characterId === member.characterId ? [[member.membershipId, pose]] : [];
    }));
    if (location.ownerCharacterId === owner.characterId && Object.keys(poses).length === Object.keys(location.poses).length) return;
    await this.repository.setVisit({ ...location, ownerCharacterId: owner.characterId, poses, updatedAt: new Date() }, context);
  }

  close(location: ExpeditionLocation, context: TransactionContext) {
    return this.repository.setVisit({ ...location, partyId: null, visitId: null, poses: {}, updatedAt: new Date() }, context);
  }
}
