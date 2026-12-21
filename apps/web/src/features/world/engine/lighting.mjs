import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { PointLight } from '@babylonjs/core/Lights/pointLight.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { campfireBlock, torchBlock } from '@game/core';
import { readDaylight } from '../model/day-clock';

const lightBlocks = {
  [campfireBlock.id]: { range: 4.5, intensity: 1.15 },
  [torchBlock.id]: { range: 3, intensity: .8 },
};

const nightSky = [.065, .09, .16];
const twilightSky = [.62, .35, .29];
const noonSky = [.57, .75, .88];
const clamp = value => Math.min(1, Math.max(0, value));
function blend(a, b, t) {
  return a.map((value, i) => value + (b[i] - value) * t);
}

export function createWorldLighting(noa, scale) {
  const { rendering } = noa;
  const scene = rendering.getScene();
  const sources = Array.from({ length: 3 }, (_, i) => {
    const light = new PointLight(`expedition-light-${i}`, Vector3.Zero(), scene);
    light.diffuse = new Color3(1, .61, .26);
    light.specular = Color3.Black();
    light.intensity = 0;
    return light;
  });
  const sun = CreateSphere('expedition-sun', { diameter: 4.2, segments: 12 }, scene);
  const sunMaterial = rendering.makeStandardMaterial('expedition-sun');
  sunMaterial.disableLighting = true;
  sunMaterial.emissiveColor.set(1, .92, .68);
  sun.material = sunMaterial;
  sun.isPickable = false;
  rendering.addMeshToScene(sun);
  sun.setEnabled(false);
  const world = document.querySelector('#world');
  let fixtures = [], nextLightUpdate = 0;

  function setBlocks(blocks) {
    fixtures = blocks.filter(block => Object.hasOwn(lightBlocks, block.blockId));
    nextLightUpdate = 0;
  }
  function update(clock, viewer) {
    const local = noa.globalToLocal([viewer.x, viewer.y, viewer.z], null, []);
    if (clock) {
      const { phase, elevation, sun: path } = readDaylight(clock);
      const sunlight = clamp(elevation * 1.7);
      const glow = clamp(1 - Math.abs(elevation) * 2);
      const sky = blend(blend(nightSky, noonSky, sunlight), twilightSky, glow * .85);
      scene.clearColor.set(...sky, 1);
      scene.ambientColor.set(.22 + sunlight * .30, .25 + sunlight * .27, .33 + sunlight * .19);
      rendering.light.direction.set(-path.x, -Math.max(.25, path.y), -path.z).normalize();
      rendering.light.diffuse.set(1, .86 + sunlight * .14, .72 + sunlight * .28);
      rendering.light.intensity = .08 + sunlight * .92;
      sun.setEnabled(elevation >= -.02);
      sun.position.set(local[0] + path.x * 64, local[1] + path.y * 64, local[2] + path.z * 64);
      if (world.dataset.dayPhase !== phase) world.dataset.dayPhase = phase;
    }
    const now = performance.now();
    if (now < nextLightUpdate) return;
    nextLightUpdate = now + 120;
    const nearest = fixtures.map(block => {
      const p = block.position;
      return { block, distance: Math.hypot(viewer.x - p.x - .5, viewer.y - p.y, viewer.z - p.z - .5) * scale };
    }).filter(({ block, distance }) => distance < lightBlocks[block.blockId].range * 2)
      .sort((a, b) => a.distance - b.distance);
    for (let i = 0; i < sources.length; i++) {
      const light = sources[i], block = nearest[i]?.block;
      if (!block) { light.intensity = 0; continue; }
      const { range, intensity } = lightBlocks[block.blockId];
      const p = block.position;
      light.position.fromArray(noa.globalToLocal([p.x + .5, p.y + 1.2, p.z + .5], null, []));
      light.range = range / scale;
      light.intensity = intensity;
    }
  }
  return { setBlocks, update };
}
