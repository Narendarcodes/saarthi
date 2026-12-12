import {useEffect, useState} from 'react';
import type {ProjectFact} from '../review/summary';
import {dprUrl} from './api';

const getJson = (url: string) => fetch(url, {cache: 'no-store'}).then(r => (r.ok ? r.json() : null)).catch(() => null);

/** Spec 02 AC2.1: project.* facts read from the main report (GET /api/dpr/project-facts). null = engine offline. */
export function useProjectFacts(): {facts: ProjectFact[] | null; loaded: boolean} {
  const [s, setS] = useState<{facts: ProjectFact[] | null; loaded: boolean}>({facts: null, loaded: false});
  useEffect(() => {
    let on = true;
    void getJson(dprUrl('/project-facts')).then(j => on && setS({facts: j?.ok && Array.isArray(j.result?.facts) ? (j.result.facts as ProjectFact[]) : null, loaded: true}));
    return () => { on = false; };
  }, []);
  return s;
}

/** IRC checks state for the to-do list: draft requirements not yet confirmed, and cited standards missing from the library. */
export type IrcState = {total: number; confirmed: number; missing: string[]} | null;
export function useIrcState(): {irc: IrcState; loaded: boolean} {
  const [s, setS] = useState<{irc: IrcState; loaded: boolean}>({irc: null, loaded: false});
  useEffect(() => {
    let on = true;
    void Promise.all([getJson('/data/dynreq-results.json'), getJson(dprUrl('/requirements'))]).then(([d, dec]) => {
      if (!on) return;
      if (!d || !Array.isArray(d.results)) return setS({irc: null, loaded: true});
      const decided = (dec?.result?.decisions ?? {}) as Record<string, {action: string}>;
      const ids: string[] = d.results.map((r: {req_id: string}) => r.req_id);
      setS({irc: {total: ids.length, confirmed: ids.filter(id => decided[id]?.action === 'accept').length,
        missing: (d.missing_standards ?? []).map((m: {code: string}) => m.code)}, loaded: true});
    });
    return () => { on = false; };
  }, []);
  return s;
}
