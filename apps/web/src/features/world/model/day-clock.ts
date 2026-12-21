import { worldDaylight, type WorldDayClock } from '@game/core';

export interface LocalWorldDayClock extends WorldDayClock {
  receivedAt: number;
}

export const monotonicEpoch = () => performance.timeOrigin + performance.now();

export function readDaylight(clock: LocalWorldDayClock) {
  return worldDaylight(clock.startedAt, clock.serverTime + Math.max(0, monotonicEpoch() - clock.receivedAt));
}
