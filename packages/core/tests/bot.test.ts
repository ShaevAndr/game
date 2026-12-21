import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, characterFighter, createCharacter, joinBattle, learnSkill, newBattle, runNpcTurns, seedContent, startBattle, victoryRecipients } from '../src';
import { fieldWithMatch, match } from './helpers/combat';

function botBattle() {
  const character = createCharacter('hero', 'Герой', seedContent, 'pyromancer'); learnSkill(character, 'strike', seedContent);
  const battle = newBattle('test', 'Бот', 'bot', 'on-match', character, seedContent); startBattle(battle, () => 0); return battle;
}
test('bot mirrors the hero without sharing mutable state or character identity', () => {
  const battle = botBattle(), [hero, bot] = battle.fighters;
  assert.equal(battle.totalWaves, 1); assert.equal(battle.activeId, hero.id);
  assert.equal(bot.npc, true); assert.equal(bot.characterId, undefined); assert.equal(bot.team, 1);
  assert.deepEqual(bot.stats, hero.stats); assert.deepEqual(bot.skillIds, hero.skillIds);
  bot.stats.attack++; bot.skillIds.push('fireball'); bot.skillEnergy = 100;
  assert.equal(hero.stats.attack, 8); assert.equal(hero.skillIds.includes('fireball'), false); assert.equal(hero.skillEnergy, 0);
});
test('other players cannot join a solo bot lobby', () => {
  const hero = createCharacter('hero', 'Герой', seedContent);
  const battle = newBattle('test', 'Бот', 'bot', 'on-match', hero, seedContent);
  for (const team of [0, 1]) assert.throws(() => joinBattle(battle, { ...hero, id: 'other' }, team), /одного игрока/);
  assert.equal(battle.fighters.length, 1);
});
test('bot completes its board and skill phases under the same v1 rules', () => {
  const battle = botBattle(), [hero, bot] = battle.fighters;
  match(battle); applyAction(battle, hero.id, { type: 'end' });
  assert.equal(battle.activeId, bot.id);
  bot.skillEnergy = 27;
  runNpcTurns(battle, fieldWithMatch());
  assert.equal(battle.activeId, hero.id); assert.equal(battle.phase, 'before');
  assert.ok(hero.hp < hero.stats.maxHp);
});
test('an injured bot can heal itself after directly matching the healing type', () => {
  const battle = botBattle(), [hero, bot] = battle.fighters;
  bot.skillIds.push('phoenix-warmth'); bot.skillEnergy = 100; bot.hp = 30; battle.activeId = bot.id;
  runNpcTurns(battle, fieldWithMatch('fire'));
  assert.equal(bot.hp, 48); assert.equal(bot.cooldowns['phoenix-warmth'], 2);
  assert.equal(battle.activeId, hero.id);
});
test('bot battle has one winner, no dungeon waves, and never awards the NPC', () => {
  const battle = botBattle(), [hero, bot] = battle.fighters;
  bot.hp = 1; hero.skillEnergy = 27; match(battle);
  applyAction(battle, hero.id, { type: 'skill', skillId: 'strike', targetId: bot.id });
  assert.equal(battle.status, 'finished'); assert.equal(battle.wave, 1); assert.equal(battle.winner, 0);
  assert.deepEqual(victoryRecipients(battle), [hero.id]);
  battle.winner = 1; assert.deepEqual(victoryRecipients(battle), []);
});

test('world encounters use a species opponent and the usual turn engine', () => {
  const hero = createCharacter('hero', 'Герой', seedContent);
  const battle = newBattle('test', 'Лесной волк', 'bot', 'on-match', hero, seedContent);
  battle.encounter = { worldId: 'forest', cellId: '1:2', kind: 'wolf', characterId: hero.id };
  startBattle(battle, () => .9);
  assert.equal(battle.fighters[0].name, 'Лесной волк');
  assert.equal(battle.fighters[0].hp, 140);
  runNpcTurns(battle);
  assert.equal(battle.activeId, hero.id);
});

test('a world encounter gives each of six heroes a turn against one opponent', () => {
  const heroes = Array.from({ length: 6 }, (_, index) => createCharacter(`hero-${index}`, `Герой ${index}`, seedContent));
  const battle = newBattle('test', 'Лесной волк', 'bot', 'on-match', heroes[0], seedContent);
  battle.encounter = { worldId: 'forest', cellId: '1:2', kind: 'wolf', characterId: heroes[0].id, participantIds: heroes.map(hero => hero.id) };
  battle.fighters.push(...heroes.slice(1).map(hero => characterFighter(hero, 0, seedContent)));
  startBattle(battle, () => 0);
  assert.equal(battle.fighters.find(fighter => fighter.npc)?.hp, 490);
  for (const hero of heroes) {
    assert.equal(battle.activeId, hero.id);
    match(battle);
    if (battle.activeId === hero.id) applyAction(battle, hero.id, { type: 'end' });
    runNpcTurns(battle, fieldWithMatch());
  }
  assert.equal(battle.activeId, heroes[0].id);
});
