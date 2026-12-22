import { useCallback, useEffect, useState } from 'react';
import { defaultWorldMapId, worldMapIdSchema } from '@game/core';

const screens = ['map', 'world', 'base', 'gathering', 'skills', 'inventory', 'crafting', 'attributes'] as const;
export type GameScreen = 'arena' | typeof screens[number];

function readRoute() {
  const hash = location.hash.slice(1);
  if (hash === 'map' || hash.startsWith('map/')) {
    const id = worldMapIdSchema.safeParse(hash.slice(4));
    return { screen: 'map', roomId: '', mapId: id.success ? id.data : defaultWorldMapId } as const;
  }
  const screen = screens.find(candidate => candidate === hash) ?? (hash === 'equipment' ? 'inventory' : 'arena');
  return { screen, roomId: screen === 'arena' ? hash : '', mapId: defaultWorldMapId } as const;
}

export function useNavigation() {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const change = () => setRoute(readRoute());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  const openRoom = useCallback((id: string) => { location.hash = id; setRoute(readRoute()); }, []);
  const openScreen = useCallback((screen: GameScreen) => {
    location.hash = screen === 'arena' ? '' : screen;
    setRoute(readRoute());
  }, []);
  const openMap = useCallback((id: string = defaultWorldMapId) => {
    location.hash = id === defaultWorldMapId ? 'map' : `map/${id}`;
    setRoute(readRoute());
  }, []);
  return { ...route, openRoom, openScreen, openMap };
}
