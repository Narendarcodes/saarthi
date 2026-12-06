import {useEffect, useState} from 'react';
import type {Snapshot} from './lineage';
import {loadCatalog, loadHealth, loadSnapshot, type Catalog, type DataSource, type Health} from './live';

/** Findings from the engine (live), else its last export; `source` says which. */
export function useSnapshot(): {snapshot: Snapshot | null; loaded: boolean; source: DataSource} {
  const [state, setState] = useState<{snapshot: Snapshot | null; loaded: boolean; source: DataSource}>({snapshot: null, loaded: false, source: 'none'});
  useEffect(() => {
    let on = true;
    void loadSnapshot().then(r => on && setState({...r, loaded: true}));
    return () => { on = false; };
  }, []);
  return state;
}

/** Engine catalogue and health; both null when the engine is not running. */
export function useEngine(): {catalog: Catalog | null; health: Health | null; loaded: boolean} {
  const [state, setState] = useState<{catalog: Catalog | null; health: Health | null; loaded: boolean}>({catalog: null, health: null, loaded: false});
  useEffect(() => {
    let on = true;
    void Promise.all([loadCatalog(), loadHealth()]).then(([catalog, health]) => on && setState({catalog, health, loaded: true}));
    return () => { on = false; };
  }, []);
  return state;
}
