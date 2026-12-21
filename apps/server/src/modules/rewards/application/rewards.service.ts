import { InventoryService } from '../../inventory/application/inventory.service';
import { Inject, Injectable } from '@nestjs/common';
import { Battle, Content, addLog, gainExperience, victoryRecipients, worldSpecies } from '@game/core';
import { TransactionContext } from '../../../shared/application/unit-of-work';
import { CharactersService } from '../../characters/application/characters.service';
import { RewardsRepository } from '../ports/rewards.repository';

@Injectable()
export class RewardsService {
  constructor(
    @Inject(RewardsRepository) private readonly repository: RewardsRepository,
    @Inject(CharactersService) private readonly characters: CharactersService,
    @Inject(InventoryService) private readonly inventory: InventoryService,
  ) {}

  async award(battle: Battle, content: Content, context: TransactionContext) {
    const config = battle.content.balance.progression ?? content.balance.progression;
    const experience = config.victoryExperience[battle.kind] ?? config.victoryExperience.duel;
    battle.rewards = [];
    // All victories acquire character locks in a stable order.
    for (const characterId of victoryRecipients(battle)) {
      await this.characters.get(characterId, content, context, true);
      if (!await this.repository.claim(battle.id, characterId, experience, context)) continue;
      let levelsGained = 0;
      const character = await this.characters.update(characterId, content, character => {
        levelsGained = gainExperience(character, experience, config);
      }, context);
      if (battle.encounter) {
        const loot = worldSpecies[battle.encounter.kind].loot.map(itemId => ({ itemId, quantity: 1 }));
        const result = await this.inventory.tryReceiveCargo(characterId, loot, content, context);
        if (!result.received) (battle.encounter.pendingTrophyCharacterIds ??= []).push(characterId);
        addLog(battle, character.name + (result.received ? ' получает трофеи — ' : ': трофеи ждут свободного места — ') +
          loot.map(entry => content.items.find(item => item.id === entry.itemId)?.name ?? entry.itemId).join(', '));
      }
      battle.rewards.push({ characterId, experience, levelsGained });
      addLog(battle, `${character.name}: +${experience} опыта${levelsGained ? `, новый уровень ${character.level}, +${levelsGained * config.skillPointsPerLevel} очков навыков` : ''}`);
    }
  }
}
