import { key } from './projection.mjs';

const size = { x: 32, y: 18, z: 32 };
const streamCenter = z => 8 + Math.round(2 * Math.sin((z - 2) / 4.5));
const hillHeight = (x, z) => Math.max(0, Math.round(7 - 0.8 * Math.hypot(x - 22, (z - 20) * 0.95)));
const trees = [[4, 6], [3, 21], [14, 14], [16, 26], [27, 8], [28, 26], [20, 28]];

export function generateSeasonalWorld(fixture, season, catalog) {
  if (season !== 'summer' && season !== 'winter') throw new RangeError(`Unknown season: ${season}`);

  const definitions = catalog.items.filter(item => item.worldObject).sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const roles = new Map();
  for (const { id, worldObject: { generation } } of definitions) {
    if (!generation?.seasons.includes(season)) continue;
    if (!roles.has(generation.role)) roles.set(generation.role, []);
    roles.get(generation.role).push(id);
  }
  const palette = definitions.map(({ id, name, worldObject }) => ({
    id, name, color: worldObject.color, allowedToolClassIds: [...worldObject.allowedToolClassIds],
    ...(worldObject.groupIds ? { groupIds: [...worldObject.groupIds] } : {}),
    ...(worldObject.passable ? { passable: true } : {}),
    ...(worldObject.liquid ? { liquid: true } : {}),
  }));

  const blocks = new Map();
  function put(x, y, z, role) {
    const ids = roles.get(role);
    if (!ids) throw new Error(`Missing block for ${role} in ${season}`);
    const coordinateHash = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
    const blockId = ids[coordinateHash % ids.length];
    const position = { x, y, z };
    blocks.set(key(position), { position, blockId });
  }

  // Fill every underground layer. The channel and hill share the same heights in both seasons.
  for (let x = 0; x < size.x; x++) {
    for (let z = 0; z < size.z; z++) {
      const bankDistance = Math.abs(x - streamCenter(z));
      const inStream = bankDistance <= 1;
      const onBank = bankDistance === 2;
      const atFord = z >= 9 && z <= 11 && bankDistance <= 3;
      const rise = hillHeight(x, z);
      // The bank is one step above the streambed and one step below the meadow.
      const top = inStream ? 2 : onBank ? 3 : 4 + rise;
      for (let y = 0; y < top; y++) put(x, y, z, y < top - 1 ? 'rock' : 'subsoil');
      put(x, top, z, atFord ? 'rock' : inStream ? 'subsoil' : 'surface');
      if (inStream) {
        put(x, 3, z, 'stream');
      } else if (atFord) {
        continue;
      } else if (onBank && (x + z) % 3 === 0) {
        put(x, top + 1, z, 'reeds');
      } else if ((x * 37 + z * 53 + x * z * 11) % 17 < 3) {
        put(x, top + 1, z, 'ground-cover');
      }
    }
  }

  // The north entrance starts at meadow level and opens into a chamber under the hill.
  for (let z = 8; z <= 22; z++) {
    const inChamber = z >= 18;
    for (let x = inChamber ? 20 : 21; x <= (inChamber ? 24 : 23); x++) {
      put(x, 4, z, 'rock');
      for (let y = 5; y <= (inChamber ? 8 : 7); y++) blocks.delete(key({ x, y, z }));
    }
  }
  for (const y of [5, 6]) {
    put(19, y, 20, 'gold-deposit');
    put(25, y, 21, 'moon-stone-deposit');
  }
  put(20, 5, 21, 'chest');
  put(24, 5, 22, 'artifact');

  for (const [x, z] of trees) {
    const top = 4 + hillHeight(x, z);
    for (let y = top + 1; y <= top + 4; y++) put(x, y, z, 'tree-trunk');
    for (let dy = 3; dy <= 5; dy++) {
      const radius = dy === 5 ? 1 : 2;
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          if (Math.abs(dx) + Math.abs(dz) > radius + (dy === 3 ? 1 : 0)) continue;
          const position = { x: x + dx, y: top + dy, z: z + dz };
          if (!blocks.has(key(position))) put(position.x, position.y, position.z, 'tree-canopy');
        }
      }
    }
  }

  const position = { x: 22, y: 5, z: 8 };
  return {
    ...fixture,
    location: { ...fixture.location, position },
    region: { ...fixture.region, size: { ...size }, palette, blocks: [...blocks.values()] },
  };
}
