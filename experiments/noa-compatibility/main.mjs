import { Engine } from 'noa-engine';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateLineSystem } from '@babylonjs/core/Meshes/Builders/linesBuilder';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { projectToNoa, key, intervalMs } from './projection.mjs';
import { createInventoryUI } from './inventory-ui.mjs';

const requestedSeason = new URLSearchParams(location.search).get('season');
const season = ['summer', 'winter'].includes(requestedSeason) ? requestedSeason : null;
const api = season ? `/probe-api?season=${season}` : '/probe-api';
const pendingKey = season ? `noa-pending-operation:${season}` : 'noa-pending-operation';
document.querySelector(`[data-season="${season ?? 'fixture'}"]`).setAttribute('aria-current', 'page');

const first = await fetch(api);
if (!first.ok) throw new Error((await first.json()).error);
let snapshot = await first.json(), projection = projectToNoa(snapshot.view, snapshot.knownAir);
let index = indexSnapshot(snapshot);
let mode = 'item', selectedRecipe = snapshot.catalog.recipes[0]?.id, sending = false, lastAttempt = 0, frames = 0, chunks = 0;
let pending = null;
try { pending = JSON.parse(sessionStorage.getItem(pendingKey) ?? 'null'); } catch { sessionStorage.removeItem(pendingKey); }
const actor = () => document.querySelector('#actor').value;
const items = () => snapshot.inventory[actor()], held = () => items().find(item => item.id === snapshot.selectedItems[actor()]);
const heldDefinition = () => index.items.get(held()?.itemId);
const groupNames = ids => (ids ?? []).map(id => index.groups.get(id)?.name).filter(Boolean).join(' · ');
const hotbar = [...document.querySelectorAll('[data-slot]')];
const host = document.querySelector('#game'), spawn = snapshot.view.location.position;
const noa = new Engine({ domElement: host, playerStart: [spawn.x + .5, spawn.y, spawn.z + .5],
  chunkSize: 8, chunkAddDistance: [2, 1], chunkRemoveDistance: [3, 2], blockTestDistance: 5,
  maxRenderRate: 60, stickyPointerLock: true, playerAutoStep: true, playerShadowComponent: false,
  clearColor: [.55, .73, .82], preventDefaults: true, skipDefaultHighlighting: true, silent: true });
const playerFeet = () => {
  const [x, y, z] = noa.entities.getPosition(noa.playerEntity);
  return { x, y, z };
};
const inReach = ({ x, y, z }, feet = playerFeet()) => Math.hypot(x - feet.x, y - feet.y, z - feet.z) <= 5;
noa.registry.registerBlock(1, { solid: true, opaque: true });
const registered = new Set();
function registerPalette() {
  for (const block of snapshot.view.region.palette) if (!registered.has(block.id)) {
    const rgb = block.color.match(/[a-f\d]{2}/gi).map(value => parseInt(value, 16) / 255);
    const solid = !block.passable && !block.liquid;
    noa.registry.registerMaterial(block.id, { color: block.liquid ? [...rgb, .68] : rgb });
    noa.registry.registerBlock(projection.types.get(block.id), { material: block.id, solid, opaque: solid, fluid: !!block.liquid });
    registered.add(block.id);
  }
}
registerPalette(); noa.blockTargetIdCheck = id => id > 1;
noa.inputs.unbind('alt-fire'); noa.inputs.bind('alt-fire', 'Mouse3');
noa.world.on('worldDataNeeded', (id, data, x, y, z) => {
  for (let i = 0; i < data.shape[0]; i++) for (let j = 0; j < data.shape[1]; j++) for (let k = 0; k < data.shape[2]; k++)
    data.set(i, j, k, projection.voxel({ x: x + i, y: y + j, z: z + k }));
  noa.world.setChunkData(id, data); chunks++;
});

function indexSnapshot({ view, catalog }) {
  const byId = rows => new Map(rows.map(row => [row.id, row]));
  return {
    blocks: new Map(view.region.blocks.map(block => [key(block.position), block])),
    palette: byId(view.region.palette),
    items: byId(catalog.items),
    groups: byId(catalog.groups ?? []),
    recipes: byId(catalog.recipes),
  };
}

function recipeMaterials(recipe) {
  return recipe.ingredients.map(({ itemId, quantity }) => ({
    name: index.items.get(itemId)?.name ?? itemId,
    quantity,
    have: items().reduce((sum, item) => item.itemId === itemId ? sum + item.quantity : sum, 0),
  }));
}
const hasMaterials = materials => materials.every(({ have, quantity }) => have >= quantity);

function placementAt(target, feet) {
  const recipe = index.recipes.get(selectedRecipe);
  if (!recipe) return { error: 'Выбери чертёж в рюкзаке' };
  const [x, y, z] = target.adjacent;
  const position = { x, y, z };
  if (!projection.inside(position) || projection.voxel(position) !== 0 || !index.blocks.has(target.position.join(','))) {
    return { error: 'На этой грани нельзя установить блок' };
  }
  if (!inReach(position, feet)) return { error: 'Подойди ближе к месту постройки' };
  if (noa.entities.isTerrainBlocked(x, y, z)) return { error: 'Здесь находится персонаж' };
  if (x === spawn.x && z === spawn.z && (y === spawn.y || y === spawn.y + 1)) return { error: 'Место нужно для входа в мир' };
  if (!hasMaterials(recipeMaterials(recipe))) return { error: 'Недостаточно материалов для постройки' };
  return { position, recipeId: recipe.id };
}

function createBlockOutline() {
  const lo = -.004, hi = 1.004;
  const corners = [
    [lo, lo, lo], [hi, lo, lo], [hi, hi, lo], [lo, hi, lo],
    [lo, lo, hi], [hi, lo, hi], [hi, hi, hi], [lo, hi, hi],
  ].map(point => Vector3.FromArray(point));
  const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  const mesh = CreateLineSystem('block-outline', { lines: edges.map(([a, b]) => [corners[a], corners[b]]) }, noa.rendering.getScene());
  mesh.color = new Color3(1, .9, .55);
  mesh.isPickable = false;
  mesh.setEnabled(false);
  noa.rendering.addMeshToScene(mesh);
  return mesh;
}
const blockOutline = createBlockOutline(), outlineLocal = [];
let faceHighlighted = false;

function highlightTarget(target) {
  const showFace = !!target && mode === 'build' && !placementAt(target).error;
  if (showFace) noa.rendering.highlightBlockFace(true, target.position, target.normal);
  else if (faceHighlighted) noa.rendering.highlightBlockFace(false);
  faceHighlighted = showFace;

  const block = target && index.blocks.get(target.position.join(','));
  const definition = heldDefinition();
  const showOutline = mode === 'item' && !!block && inReach(block.position) && !!definition?.toolClassId
    && ['tool', 'weapon'].includes(definition.kind)
    && !!index.palette.get(block.blockId)?.allowedToolClassIds?.includes(definition.toolClassId);
  if (showOutline) blockOutline.position.fromArray(noa.globalToLocal(target.position, null, outlineLocal));
  blockOutline.setEnabled(showOutline);
}

const ui = createInventoryUI({
  onSelect: id => { void selectItem(id); },
  onDrop: (id, quantity) => { void mutate({ type: 'drop', instanceId: id, quantity }); },
  onRecipe: id => { selectedRecipe = id; mode = 'build'; renderInventory(); notice('Чертёж выбран. Закрой рюкзак и установи блок через ПКМ.'); },
  onClose: closeInventory,
});
function notice(message) {
  document.querySelector('#notice').textContent = message; document.querySelector('#inventory-message').textContent = message;
}
function renderInventory() {
  if (!ui.dialog.open) return;
  const blueprints = snapshot.catalog.recipes.map(recipe => {
    const materials = recipeMaterials(recipe);
    return { id: recipe.id, name: recipe.name, materials, available: hasMaterials(materials), groups: groupNames(recipe.groupIds) };
  });
  ui.render(snapshot, actor(), { building: mode === 'build', selectedRecipe, busy: sending || !!pending, blueprints });
}
function openInventory() {
  if (ui.dialog.open) return;
  highlightTarget(null);
  noa.container.setPointerLock(false); noa.setPaused(true); noa.inputs.disabled = true; noa.inputs.preventDefaults = false;
  for (const binding of Object.keys(noa.inputs.state)) noa.inputs.state[binding] = false;
  ui.dialog.showModal(); renderInventory();
}
function closeInventory() {
  ui.dialog.close(); noa.inputs.disabled = false; noa.inputs.preventDefaults = true;
  for (const binding of Object.keys(noa.inputs.state)) noa.inputs.state[binding] = false;
  noa.setPaused(false);
}
const dropMeshes = new Map();
function sync(next) {
  if (next.view.revision < snapshot.view.revision) return;
  const changed = next.view.revision !== snapshot.view.revision || JSON.stringify(next.catalog) !== JSON.stringify(snapshot.catalog);
  const old = projection; snapshot = next; projection = projectToNoa(snapshot.view, snapshot.knownAir, old.types); index = indexSnapshot(snapshot); registerPalette();
  const size = snapshot.view.region.size;
  for (let x = 0; x < size.x; x++) for (let y = 0; y < size.y; y++) for (let z = 0; z < size.z; z++) {
    const p = { x, y, z }, id = projection.voxel(p); if (id !== old.voxel(p)) noa.setBlock(id, x, y, z);
  }
  for (const [id, mesh] of dropMeshes) if (!snapshot.drops.some(drop => drop.id === id)) { mesh.material?.dispose(); mesh.dispose(); dropMeshes.delete(id); }
  for (const drop of snapshot.drops) if (!dropMeshes.has(drop.id)) {
    const mesh = CreateBox(`drop-${drop.id}`, { size: .25 }, noa.rendering.getScene());
    mesh.position.set(drop.position.x, drop.position.y + .15, drop.position.z);
    mesh.material = noa.rendering.makeStandardMaterial(); mesh.material.diffuseColor = new Color3(.95, .73, .35); dropMeshes.set(drop.id, mesh);
  }
  if (changed) renderInventory();
}
async function command(value, retry = false) {
  if (sending || pending && !retry) throw new Error('Сначала повтори ожидающее действие');
  const request = retry ? pending : { ...value, actor: value.actor ?? actor(), operationId: value.operationId ?? crypto.randomUUID(),
    playerPosition: value.playerPosition ?? playerFeet() };
  sessionStorage.setItem(pendingKey, JSON.stringify(request)); pending = request; sending = true;
  document.querySelector('#retry').hidden = true; renderInventory();
  try {
    const response = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(10000) });
    const next = await response.json();
    if (!response.ok) {
      if (response.status < 500) { pending = null; sessionStorage.removeItem(pendingKey); }
      throw new Error(next.error);
    }
    pending = null; sessionStorage.removeItem(pendingKey); sync(next); return next;
  } finally { sending = false; document.querySelector('#retry').hidden = !pending; renderInventory(); }
}
async function mutate(value) {
  try { await command(value); notice('Готово.'); return true; }
  catch (error) { notice(pending ? 'Ответ не получен. Нажми «Повторить действие», чтобы безопасно уточнить результат.' : error.message); return false; }
}
function nearbyDrop() {
  const p = noa.entities.getPosition(noa.playerEntity);
  return snapshot.drops.map(drop => ({ drop, distance: Math.hypot(drop.position.x - p[0], drop.position.y - p[1], drop.position.z - p[2]) }))
    .filter(row => (!row.drop.owner || row.drop.owner === actor()) && row.distance < 2.5).sort((a, b) => a.distance - b.distance)[0]?.drop;
}
async function act() {
  const target = noa.targetedBlock;
  if (sending || pending || ui.dialog.open || !noa.container.hasPointerLock || !target) return;
  const [x, y, z] = target.position;
  const source = { x, y, z }, playerPosition = playerFeet();
  if (mode === 'build') {
    const placement = placementAt(target, playerPosition);
    if (placement.error) return notice(placement.error);
    await mutate({ type: 'place', ...placement, playerPosition, ...(season ? { source } : {}) });
  } else {
    if (!inReach(source, playerPosition)) return notice('Подойди ближе к объекту');
    await mutate({ type: 'hit', position: source, playerPosition });
  }
}
async function selectItem(id) {
  if (snapshot.selectedItems[actor()] !== id) {
    const selected = await mutate({ type: 'select', instanceId: id });
    if (!selected) return;
  }
  mode = 'item';
  renderInventory();
}
async function select(slot) {
  if (slot === 'build') { mode = 'build'; renderInventory(); return; }
  const candidate = items().find(item => index.items.get(item.itemId)?.toolClassId === slot);
  if (!candidate) return notice('В рюкзаке нет такого инструмента');
  await selectItem(candidate.id);
}
for (const button of hotbar) button.onclick = () => { void select(button.dataset.slot); };
document.querySelector('#open-inventory').onclick = openInventory;
document.querySelector('#actor').onchange = () => { mode = 'item'; renderInventory(); };
document.querySelector('#retry').onclick = async () => { try { await command(null, true); notice('Действие подтверждено.'); } catch (error) { notice(error.message); } };
document.addEventListener('keydown', event => {
  if (event.code === 'Escape') { if (ui.dialog.open) closeInventory(); else noa.container.setPointerLock(false); return; }
  if (event.target.closest('a,select,button,input,textarea')) return;
  if (event.code === 'KeyI' && !event.repeat) { event.preventDefault(); if (ui.dialog.open) closeInventory(); else openInventory(); return; }
  if (ui.dialog.open || event.repeat) return;
  const button = hotbar.find(button => button.dataset.key === event.code && !button.hidden);
  if (button) void select(button.dataset.slot);
  if (event.code === 'KeyE') { const pile = nearbyDrop(); if (pile) void mutate({ type: 'pickup', dropId: pile.id }); }
});
noa.inputs.down.on('alt-fire', () => { if (mode === 'build') void act(); });
noa.on('tick', () => {
  const now = performance.now();
  if (mode === 'item' && noa.inputs.state.fire && now - lastAttempt >= intervalMs + 30) { lastAttempt = now; void act(); }
});
noa.on('beforeRender', () => highlightTarget(ui.dialog.open ? null : noa.targetedBlock));
noa.on('afterRender', () => {
  frames++;
  const p = noa.targetedBlock?.position, block = p && index.blocks.get(p.join(','));
  const type = block && index.palette.get(block.blockId);
  document.querySelector('#target').textContent = type?.name ?? 'Наведи прицел на объект';
  document.querySelector('#target-groups').textContent = groupNames(type?.groupIds);
  const hasHp = block?.maxHp > 0;
  document.querySelector('#hp').textContent = hasHp ? `HP ${block.hp} / ${block.maxHp}` : '—';
  document.querySelector('#progress').max = hasHp ? block.maxHp : 100; document.querySelector('#progress').value = hasHp ? block.hp : 100;
  const definition = heldDefinition();
  const recipe = index.recipes.get(selectedRecipe);
  document.querySelector('#held').textContent = mode === 'build'
    ? (recipe?.name ?? 'Выбери чертёж в рюкзаке')
    : `В руке: ${definition?.name ?? 'Ничего'}`;
  document.querySelector('#cargo').textContent = `Рюкзак: ${items().length} / ${snapshot.capacity} мест`;
  for (const button of hotbar) {
    const { slot } = button.dataset;
    if (slot === 'shovel') button.hidden = !items().some(item => index.items.get(item.itemId)?.toolClassId === 'shovel');
    button.setAttribute('aria-pressed', String(slot === 'build' ? mode === 'build' : mode === 'item' && definition?.toolClassId === slot));
  }
  const pile = nearbyDrop(); document.querySelector('#nearby').textContent = pile ? `E · Подобрать: ${index.items.get(pile.itemId)?.name ?? pile.itemId} ×${pile.quantity}` : '';
});
setInterval(async () => {
  if (sending) return;
  try { const response = await fetch(api, { signal: AbortSignal.timeout(10000) }); if (!response.ok) throw new Error('Сервер недоступен'); sync(await response.json()); }
  catch (error) { notice(error.message); }
}, 500);
document.querySelector('#reset').onclick = async () => { try { await command({ type: 'reset' }); location.reload(); } catch (error) { notice(error.message); } };
document.querySelector('#retry').hidden = !pending;
notice(pending ? 'Есть неподтверждённое действие. Нажми «Повторить действие».' : 'I — рюкзак. Выбери инструмент или чертёж постройки.');
window.probe = { noa, command, snapshot: () => snapshot, stats: () => ({ frames, chunks, dropMeshes: dropMeshes.size }), select, openInventory, closeInventory };
