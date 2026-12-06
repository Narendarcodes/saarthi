import {useEffect, useState} from 'react';
import {Spinner} from '@astryxdesign/core/Spinner';
import {CORRIDOR_URL, parseCorridor, type LiveCorridor} from '../corridor/liveCorridor';
import {useSnapshot} from '../data/useSnapshot';
import {CorridorW8} from './CorridorW8';

/**
 * Corridor route: W8 corridor brief (wireframes/doc.md W8) on real local data only.
 * public/data/corridor.json (scripts/extract_corridor.py over Schedule B) gives the tracks;
 * public/data/hyperion-workbench.json gives the findings. Both are git-ignored (NHAI data).
 * Either file may be missing: the screen then labels what is a placeholder.
 */
export function Corridor(_: {projectId: string}) {
  const {snapshot, loaded} = useSnapshot();
  const corridor = useLiveCorridor();
  if (!loaded || !corridor.loaded) return <Spinner label="Reading the corridor" />;
  return <CorridorW8 snapshot={snapshot} corridor={corridor.data} />;
}

function useLiveCorridor(): {data: LiveCorridor | null; loaded: boolean} {
  const [c, setC] = useState<{data: LiveCorridor | null; loaded: boolean}>({data: null, loaded: false});
  useEffect(() => {
    let on = true;
    fetch(CORRIDOR_URL, {cache: 'no-store'}).then(r => (r.ok ? r.json() : null)).catch(() => null).then(j => on && setC({data: parseCorridor(j), loaded: true}));
    return () => { on = false; };
  }, []);
  return c;
}
