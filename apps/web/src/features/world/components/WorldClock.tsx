import { useEffect, useState } from 'react';
import { readDaylight, type LocalWorldDayClock } from '../model/day-clock';

const phaseNames = { dawn: 'Рассвет', day: 'День', dusk: 'Сумерки', night: 'Ночь' };

export function WorldClock({ clock, showDay }: { clock: LocalWorldDayClock; showDay: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => tick(value => value + 1), 500);
    return () => clearInterval(interval);
  }, []);
  const { phase, minute, day } = readDaylight(clock);
  const hh = String(Math.floor(minute / 60)).padStart(2, '0');
  const mm = String(minute % 60).padStart(2, '0');
  return <span className="world-clock" aria-label="Время экспедиции">
    {showDay && <span>День {day} · </span>}<time>{hh}:{mm}</time> · {phaseNames[phase]}
  </span>;
}
