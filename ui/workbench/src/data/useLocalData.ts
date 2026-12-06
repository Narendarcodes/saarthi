import {useEffect, useState} from 'react';
import type {Snapshot} from './lineage';
import {loadSnapshot} from './live';
import {CORRIDOR_URL, parseCorridor, type LiveCorridor} from '../corridor/liveCorridor';
import {deriveProject, type ProjectSummary} from './projects';

const getJson = (url: string) => fetch(url, {cache: 'no-store'}).then(r => (r.ok ? r.json() : null)).catch(() => null);

/** Loads findings (live from the engine, else its last export) and the corridor once. `loaded` turns true even when both are missing. */
export function useLocalData(): {snapshot: Snapshot | null; corridor: LiveCorridor | null; project: ProjectSummary | null; loaded: boolean} {
  const [s, set] = useState<{snapshot: Snapshot | null; corridor: LiveCorridor | null; loaded: boolean}>({snapshot: null, corridor: null, loaded: false});
  useEffect(() => {
    let live = true;
    Promise.all([loadSnapshot(), getJson(CORRIDOR_URL)]).then(([a, b]) => live && set({snapshot: a.snapshot, corridor: parseCorridor(b), loaded: true}));
    return () => { live = false; };
  }, []);
  return {...s, project: s.loaded ? deriveProject(s.snapshot, s.corridor) : null};
}
