import type { WorldPosition } from '../world/types';
import { worldBodyCollides, worldMovementRules, type WorldSolid } from '../world/movement';
import type { HomeBaseBlockGroup } from './catalog';
import type { HomeBaseState } from './index';
import type { HomeBaseTerrain } from './terrain';

export interface SeasonalHomeBase extends HomeBaseState {
  terrain: HomeBaseTerrain;
  blockGroups: HomeBaseBlockGroup[];
}

export interface HomeBaseExpeditionPose {
  characterId: string;
  position: WorldPosition;
  yaw: number;
  updatedAt: number;
  walkCredit?: number;
  lastHitAt?: number;
}

export type HomeBaseExpeditionPoses = Record<string, HomeBaseExpeditionPose>;

/** Checks a reported Unity sweep, including a one-cell ledge or a fall. */
export function homeBaseExpeditionStep(from: WorldPosition, to: WorldPosition, elapsed: number, scale: number, solid: WorldSolid) {
  const height = (to.y - from.y) * scale;
  if (height > worldMovementRules.jumpMeters * elapsed + scale ||
      -height > 27 * elapsed + .25 || worldBodyCollides(to, solid, scale)) return false;
  const clear = (a: WorldPosition, b: WorldPosition) => {
    const steps = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) * 8);
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      if (worldBodyCollides({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }, solid, scale)) return false;
    }
    return true;
  };
  if (clear(from, to)) return true;
  const ledge = height > 0 ? { ...from, y: to.y } : { ...to, y: from.y };
  return clear(from, ledge) && clear(ledge, to);
}
