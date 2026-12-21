import type { WorldBlockDefinition } from './types';

export const worldDayDurationMs = 12 * 60 * 1000;
const startMinute = 8 * 60;
const minutesPerDay = 24 * 60;

export interface WorldDayClock {
  startedAt: number;
  serverTime: number;
}

export function worldDaylight(startedAt: number, now: number) {
  const elapsed = Math.max(0, now - startedAt);
  const minutes = elapsed * minutesPerDay / worldDayDurationMs + startMinute;
  const minute = minutes % minutesPerDay;
  const angle = (minute / minutesPerDay - .25) * 2 * Math.PI;
  const elevation = Math.sin(angle);
  const phase: 'night' | 'dawn' | 'day' | 'dusk' = minute < 5 * 60 || minute >= 19 * 60 ? 'night' :
    minute < 7 * 60 ? 'dawn' : minute < 17 * 60 ? 'day' : 'dusk';
  return { day: Math.floor(minutes / minutesPerDay) + 1, minute: Math.floor(minute), phase, elevation,
    sun: { x: Math.cos(angle), y: elevation, z: .35 } };
}

export const torchBlock: WorldBlockDefinition = {
  id: 'torch', name: 'Факел', color: '#e5a749', maxHp: 25,
  harvest: { resourceId: 'world-torch', resourceType: 'tree', level: 1, allowedToolClassIds: ['axe'],
    drops: [{ itemId: 'oak-wood', quantity: 1, chanceBps: 10000 }] },
};
