import { Action, Battle, BattleEncounter, Character, Content } from './types';
import { BattlefieldEngine, BattlefieldOptions, defaultBattlefieldEngine } from './battlefield';
import { characterFighter } from './combat/common';
import { DEFAULT_TURN_SECONDS } from './combat/belt';
import { applyMatchedAction, runMatchedNpcTurns } from './combat/matched';
export { characterFighter, addLog, joinBattle, startBattle } from './combat/common';

export function pendingWorldTrophies(encounter?: BattleEncounter): readonly string[] {
  return encounter?.pendingTrophyCharacterIds ?? (encounter?.pendingLoot ? [encounter.characterId] : []);
}

export function newBattle(id: string, name: string, kind: Battle['kind'], rule: Battle['rule'], creator: Character, content: Content, options: BattlefieldOptions = {}, fieldEngine: BattlefieldEngine = defaultBattlefieldEngine): Battle {
  const field = fieldEngine.create(options);
  return { turnDurationSeconds: DEFAULT_TURN_SECONDS, id, name, kind, rule: 'on-match', combatVersion: 1, ...(content.effectsVersion === 1 ? { effectsVersion: 1 as const, effectSequence: 0 } : {}), skillChoices: [], matchedElements: [], status: 'waiting', version: 0, board: field.board, battlefield: field.config, boardMoves: [], fighters: [characterFighter(creator, 0, content)], activeId: null, turn: 0, phase: 'before', usedSkill: false, pendingMatch: 0, wave: 1, totalWaves: kind === 'dungeon' ? content.balance.dungeonWaves.length : 1, winner: null, log: [kind === 'duel' ? 'Комната создана. Ожидайте вызовов от соперников.' : 'Комната создана. Пригласите игроков или начните бой.'], content: structuredClone(content), createdAt: new Date().toISOString() };
}

export function applyAction(battle: Battle, actorId: string, action: Action, random = Math.random, fieldEngine: BattlefieldEngine = defaultBattlefieldEngine, onBeforeCascades?: (battle: Battle) => void) {
  return applyMatchedAction(battle, actorId, action, random, fieldEngine, onBeforeCascades);
}
export function runNpcTurns(battle: Battle, fieldEngine: BattlefieldEngine = defaultBattlefieldEngine, onAction?: (battle: Battle) => void) {
  return runMatchedNpcTurns(battle, fieldEngine, onAction);
}
