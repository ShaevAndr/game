import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';

export function createPlacedObjectMesh(noa, kind) {
  const scene = noa.rendering.getScene();
  const parts = [];
  const materials = new Map();

  function part(x, y, z, width, height, depth, color) {
    if (!materials.has(color)) {
      const material = new StandardMaterial(kind, scene);
      material.diffuseColor = Color3.FromHexString(color);
      material.specularColor = Color3.Black();
      materials.set(color, material);
    }
    const mesh = CreateBox(kind, { width, height, depth }, scene);
    mesh.position.set(x, y, z);
    mesh.material = materials.get(color);
    parts.push(mesh);
    return mesh;
  }

  if (kind === 'chest') {
    part(0, .23, 0, .86, .46, .71, '#83502c');
    part(0, .53, 0, .91, .21, .76, '#ac743c');
    part(0, .45, 0, .93, .046, .77, '#3f2a22');
    for (const x of [-.30, .30]) {
      part(x, .30, 0, .08, .60, .75, '#453f38');
      part(x, .62, 0, .08, .04, .76, '#453f38');
    }
    part(0, .44, .39, .17, .18, .04, '#e6b860');
    part(0, .43, .416, .04, .065, .012, '#433525');
  } else {
    const ripe = kind === 'ripe-herb';
    const height = ripe ? .72 : .34;
    part(0, .028, 0, .74, .056, .74, '#674832');
    part(0, height / 2, 0, .057, height, .057, '#448749');
    part(-.13, height * .47, 0, .29, .062, .12, '#5e9f46').rotation.z = -.55;
    part(.13, height * .65, .025, .31, .062, .14, '#6bb450').rotation.z = .55;
    if (ripe) {
      part(0, .62, -.13, .12, .07, .27, '#65a749').rotation.x = .55;
      part(0, .72, 0, .15, .12, .15, '#e7cd7e');
    }
  }

  const mesh = Mesh.MergeMeshes(parts, true, true, undefined, false, true);
  mesh.isVisible = false;
  return mesh;
}
