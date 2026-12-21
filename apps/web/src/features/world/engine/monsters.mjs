import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { worldSpecies } from '@game/core';

const models = new Map();
const colors = { wolf: '#788798', boar: '#844b33', ent: '#72502f', golem: '#626275' };
function model(noa, kind) {
  const scene = noa.rendering.getScene(), root = new TransformNode(kind, scene);
  const animal = kind === 'wolf' || kind === 'boar', legs = [];
  function part(x,y,z,width,height,depth,color = colors[kind]) {
    const mesh = CreateBox(kind, { width, height, depth }, scene);
    mesh.parent = root;
    mesh.position.set(x,y,z);
    mesh.material = new StandardMaterial(kind, scene);
    mesh.material.diffuseColor = Color3.FromHexString(color);
    mesh.material.specularColor = Color3.Black();
    noa.rendering.addMeshToScene(mesh);
    return mesh;
  }
  const dark = '#30252a', light = '#e8d7b6';
  if (animal) {
    part(0,.92,0,.9,.83,1.52);
    part(0,1.27,.68,.85,.78,.75);
    part(0,1.1,1.18,.54,.35,.37,kind === 'wolf' ? light : '#ba7560');
    part(0,1.16,1.39,.31,.16,.09,dark);
    part(0,1.05,-.96,.21,.23,.55).rotation.x = .55;
    for (const x of [-.29,.29]) {
      part(x,1.75,.65,.22,.35,.24,dark);
      part(x,1.36,1.07,.12,.1,.05,'#ffc450');
      if (kind === 'boar') part(x,.99,1.26,.1,.31,.12,light);
      for (const z of [-.53,.53]) legs.push(part(x,.32,z,.24,.64,.27,dark));
    }
  } else {
    const accent = kind === 'ent' ? '#46904b' : '#74d9ed';
    part(0,1.52,0,1.25,1.45,.84);
    part(0,2.52,0,1,.85,.84);
    part(0,1.6,.45,.36,.38,.12,accent).rotation.z = .78;
    for (const side of [-1,1]) {
      legs.push(part(side*.36,.43,0,.48,.86,.54));
      part(side*.91,1.49,0,.5,1.44,.63);
      part(side*.23,2.61,.44,.22,.1,.08,accent);
      if (kind === 'ent') part(side*.51,3.04,0,1.14,.68,1.32,accent);
    }
  }
  const label = CreatePlane('name', { width: 3.8, height: .71 }, scene);
  label.parent = root; label.position.y = animal ? 2.45 : 3.9; label.billboardMode = 7;
  const mat = new StandardMaterial('label',scene);
  const tex = new DynamicTexture('name', { width: 512, height: 96 },scene,false);
  mat.diffuseTexture = tex; tex.hasAlpha = true; mat.useAlphaFromDiffuseTexture = true;
  mat.disableLighting = true; mat.emissiveColor = Color3.White(); label.material = mat;
  noa.rendering.addMeshToScene(label);
  const species = worldSpecies[kind];
  return { root, legs, draw(mob) {
    tex.drawText(`${mob.contact ? '[E] ' : mob.chasing ? '! ' : ''}${species.name} · ур. ${species.level} · ${species.hp} HP`,
      null, 60, 'bold 25px sans-serif', 'white', mob.chasing ? '#862d22' : '#182422');
  } };
}
export function renderMonsters(noa, mobs, dt) {
  for (const [kind, entry] of models) if (!mobs.some(m => m.kind === kind)) {
    entry.root.dispose(false, true); models.delete(kind);
  }
  for (const mob of mobs) {
    const { kind, position: p } = mob;
    const target = noa.globalToLocal([p.x,p.y,p.z], null, []);
    if (!models.has(kind)) {
      const entry = model(noa,kind); entry.root.position.fromArray(target); models.set(kind,entry);
    }
    const entry = models.get(kind), root = entry.root, key = [mob.contact,mob.chasing].join();
    if (entry.key !== key) { entry.draw(mob); entry.key = key; }
    const dx = target[0] - root.position.x, dz = target[2] - root.position.z;
    const walking = Math.hypot(dx,dz) > .02;
    if (walking) {
      const turn = Math.atan2(dx, dz) - root.rotation.y;
      const shortestTurn = Math.atan2(Math.sin(turn), Math.cos(turn));
      root.rotation.y += shortestTurn * (1 - Math.exp(-dt / 85));
    }
    const t = 1 - Math.exp(-dt / 80);
    root.position.x += dx*t; root.position.z += dz*t; root.position.y += (target[1]-root.position.y)*t;
    entry.legs.forEach((leg,i) => { leg.rotation.x = walking ? Math.sin(performance.now()/ 70 + i*Math.PI)*.38 : 0; });
  }
}
