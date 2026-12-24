import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import {
  homeBaseSeasonalPlot, type Account, type Character, type ChatFeed, type ChatMessage, type HomeBaseAction, type HomeBaseView, type InventoryResult, type InventoryView,
  type PartyAction, type PartyCommandResult, type PartyState, type WorldPosition,
} from '@game/core';
import { InventoryService } from '../../src/modules/inventory/application/inventory.service';

type Request = <T>(path: string, body?: object, status?: number) => Promise<T>;
interface Visit {
  visitId: string; locationId: string; membershipId: string; leaderPlayerId: string; revision: number;
  players: { characterId: string; position: WorldPosition; online: boolean }[];
}
interface ExpeditionReply { visit: Visit | null; accepted?: boolean }

export async function verifyHomeBaseExpedition(app: INestApplication,
  leader: { request: Request; hero: Character; account: Account }, guest: { request: Request; hero: Character; account: Account }) {
  const prefix = '/home-base/expeditions';
  const inventory = app.get(InventoryService);
  const stock = async ({ request, hero }: typeof leader, itemId: string) => {
    const state = await request<InventoryView>(`/characters/${hero.id}/inventories`);
    return state.items.filter(item => item.inventoryId === hero.id && item.itemId === itemId).reduce((sum, item) => sum + item.quantity, 0);
  };
  const manage = async (request: Request, action: PartyAction) => {
    const { party } = await request<PartyState>('/parties');
    return request<PartyCommandResult>('/parties/actions', { operationId: randomUUID(), expectedPartyId: party?.id ?? null,
      expectedRevision: party?.revision ?? 0, action });
  };
  const begin = { operationId: randomUUID(), season: 'summer' };
  const started = (await leader.request<ExpeditionReply>(prefix + '/enter', begin)).visit;
  assert.ok(started);
  const visitPath = `${prefix}/${started.visitId}`;
  assert.deepEqual((await leader.request<ExpeditionReply>(prefix + '/enter', begin)).visit, started);
  await guest.request(visitPath + '/state', undefined, 403);

  const spawn = homeBaseSeasonalPlot.spawn;
  const pose = (request: Request, membershipId: string, position: WorldPosition) =>
    request<ExpeditionReply>(visitPath + '/position', { membershipId, position, yaw: 20 });
  const firstStep = { ...spawn, z: spawn.z + 1 };
  const leaderAt = { ...spawn, z: spawn.z + 2 };
  const guestAt = { ...leaderAt, x: leaderAt.x + .1 };
  assert.equal((await pose(leader.request, started.membershipId, firstStep)).accepted, true);
  const invitation = await manage(leader.request, { type: 'invite', targetPlayerId: guest.account.id });
  const { incoming } = await guest.request<PartyState>('/parties');
  assert.equal(incoming[0]?.id, invitation.invitationId);
  await manage(guest.request, { type: 'accept', invitationId: incoming[0].id });
  const joined = (await guest.request<ExpeditionReply>(prefix + '/current')).visit;
  assert.ok(joined);
  assert.equal(joined.visitId, started.visitId);
  assert.notEqual(joined.membershipId, started.membershipId);
  assert.deepEqual(joined.players.find(player => player.characterId === guest.hero.id)?.position, spawn);
  assert.deepEqual(joined.players.find(player => player.characterId === leader.hero.id)?.position, firstStep);
  assert.equal((await pose(guest.request, joined.membershipId, firstStep)).accepted, true);
  await delay(330);
  assert.equal((await pose(leader.request, started.membershipId, leaderAt)).accepted, true);
  assert.equal((await pose(guest.request, joined.membershipId, guestAt)).accepted, true);
  const refused = await pose(guest.request, joined.membershipId, { ...guestAt, z: 50 });
  assert.equal(refused.accepted, false);
  assert.deepEqual(refused.visit?.players.find(player => player.characterId === guest.hero.id)?.position, guestAt);
  assert.equal(refused.visit?.revision, 0);
  await guest.request(visitPath + '/leave', { operationId: randomUUID(), membershipId: joined.membershipId }, 403);
  const message = await leader.request<ChatMessage>('/chat/messages', { operationId: randomUUID(), authorCharacterId: leader.hero.id,
    destination: { kind: 'party', partyId: invitation.party!.id }, segments: [{ kind: 'text', text: 'У входа в пещеру' }] });
  assert.ok((await guest.request<ChatFeed>('/chat/feed?view=party')).messages.some(entry => entry.id === message.id));

  const state = (request: Request) => request<HomeBaseView>(visitPath + '/state');
  const actionCommand = (membershipId: string, expectedRevision: number, action: HomeBaseAction) =>
    ({ operationId: randomUUID(), membershipId, season: 'summer', expectedRevision, action });
  const actor = leader.hero.id;
  await inventory.receive(actor, 'oak-wood', 12, randomUUID());
  await inventory.receive(actor, 'tree-resin', 12, randomUUID());
  const offCenter = { y: spawn.y, z: spawn.z + 3 };
  const chestPosition = { ...offCenter, x: spawn.x + 1 };
  const placed = await leader.request<HomeBaseView>(visitPath + '/actions', actionCommand(started.membershipId, 0,
    { type: 'place', kind: 'chest', player: leaderAt, position: chestPosition, source: { ...chestPosition, y: chestPosition.y - 1 } }));
  const chest = placed.objects.find(object => object.kind === 'chest');
  assert.ok(chest);
  const chestPath = `${visitPath}/chests/${chest.inventoryId}`;
  assert.deepEqual(await state(guest.request), placed);
  const leaderView = await leader.request<InventoryView>(chestPath);
  const wood = leaderView.items.find(item => item.itemId === 'oak-wood' && item.inventoryId === actor)!;
  assert.ok(wood);
  const deposit = { operationId: randomUUID(), membershipId: started.membershipId, expectedRevision: placed.revision,
    instanceId: wood.id, quantity: 1, direction: 'deposit' };
  const moved = await leader.request<InventoryResult>(chestPath, deposit);
  assert.deepEqual(await leader.request<InventoryResult>(chestPath, deposit), moved);
  const guestView = await guest.request<InventoryView>(chestPath);
  assert.equal(guestView.items.find(item => item.id === moved.itemIds[0])?.inventoryId, chest.inventoryId);
  const withdraw = { operationId: randomUUID(), membershipId: joined.membershipId, expectedRevision: placed.revision + 1,
    instanceId: moved.itemIds[0], quantity: 1, direction: 'withdraw' };
  const guestStock = await stock(guest, 'oak-wood');
  assert.deepEqual((await guest.request<InventoryResult>(chestPath, withdraw)).itemIds, moved.itemIds);
  assert.equal(await stock(guest, 'oak-wood'), guestStock + 1);
  await guest.request(chestPath, { ...withdraw, operationId: randomUUID() }, 409);

  const blockPosition = { ...offCenter, x: spawn.x - 2 };
  const blockBuilt = await leader.request<HomeBaseView>(visitPath + '/actions',
    actionCommand(started.membershipId, placed.revision + 2, { type: 'place', kind: 'planks', player: leaderAt,
      position: blockPosition, source: { ...blockPosition, y: blockPosition.y - 1 } }));
  const axe = (view: InventoryView, ownerId: string) => view.items.find(item => item.inventoryId === ownerId && item.itemId === 'woodcutting-axe')!;
  const leaderAxe = axe(await leader.request<InventoryView>(chestPath), actor);
  const guestAxe = axe(await guest.request<InventoryView>(chestPath), guest.hero.id);
  const attack = (member: string, revision: number, player: WorldPosition, instanceId: string) =>
    actionCommand(member, revision, { type: 'hit', player, position: blockPosition, instanceId });
  let edited = await leader.request<HomeBaseView>(visitPath + '/actions', attack(started.membershipId, blockBuilt.revision, leaderAt, leaderAxe.id));
  const beforeLeader = await stock(leader, 'oak-wood'), beforeGuest = await stock(guest, 'oak-wood');
  let lastHit: ReturnType<typeof attack> | undefined;
  for (let hit = 0; hit < 5 && edited.objects.some(object => object.kind === 'planks'); hit++) {
    if (hit) await delay(260);
    lastHit = attack(joined.membershipId, edited.revision, guestAt, guestAxe.id);
    edited = await guest.request<HomeBaseView>(visitPath + '/actions', lastHit);
  }
  assert.ok(lastHit);
  assert.ok(!edited.objects.some(object => object.kind === 'planks'));
  await guest.request(visitPath + '/actions', lastHit);
  assert.equal(await stock(leader, 'oak-wood'), beforeLeader);
  assert.equal(await stock(guest, 'oak-wood'), beforeGuest + 1);

  await manage(leader.request, { type: 'leave' });
  assert.deepEqual(await leader.request(prefix + '/current'), { visit: null });
  assert.deepEqual(await leader.request(prefix + '/enter', begin), { visit: null });
  assert.equal((await leader.request<PartyState>('/parties')).party, null);
  assert.ok(!(await leader.request<ChatFeed>('/chat/feed?view=party')).messages.some(entry => entry.id === message.id));
  await leader.request(visitPath + '/state', undefined, 403);
  const handedOff = (await guest.request<ExpeditionReply>(prefix + '/current')).visit;
  assert.ok(handedOff);
  assert.equal(handedOff.leaderPlayerId, guest.account.id);
  assert.equal(handedOff.visitId, started.visitId);
  assert.equal(handedOff.locationId, started.locationId);

  return async () => {
    assert.deepEqual(await state(guest.request), edited);
    const leave = { operationId: randomUUID(), membershipId: joined.membershipId };
    assert.deepEqual(await guest.request(visitPath + '/leave', leave), { visit: null });
    assert.deepEqual(await guest.request(visitPath + '/leave', leave), { visit: null });
    assert.deepEqual(await guest.request(prefix + '/current'), { visit: null });
    const saved = await guest.request<{ locations: { locationId: string; season: string }[] }>(prefix + '/saved');
    assert.equal(saved.locations[0]?.locationId, started.locationId);
    assert.deepEqual(await leader.request(prefix + '/saved'), { locations: [] });
    const resumed = (await guest.request<ExpeditionReply>(prefix + '/enter', { operationId: randomUUID(), locationId: started.locationId })).visit;
    assert.ok(resumed);
    assert.equal(resumed.locationId, started.locationId);
    assert.notEqual(resumed.visitId, started.visitId);
    assert.deepEqual(await guest.request(`${prefix}/${resumed.visitId}/state`), edited);
    await guest.request(visitPath + '/state', undefined, 404);
  };
}
