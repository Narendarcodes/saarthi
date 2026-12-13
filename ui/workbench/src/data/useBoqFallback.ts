import {useEffect, useState} from 'react';
import {dprUrl} from './api.ts';

export type BoqFindingsLite = {workbook?: {path?: string; sheets?: number; sha256?: string} | null; run_at?: string | null};

/**
 * Owner 13 Dec 2026: Overview and Documents list the cost workbook from the document catalogue. Only when the catalogue
 * has no cost document (`needed`) do they read GET /api/dpr/boq for the workbook the BOQ tools last checked.
 */
export function useBoqFallback(projectId: string, needed: boolean): BoqFindingsLite | null {
  const [findings, setFindings] = useState<BoqFindingsLite | null>(null);
  useEffect(() => {
    if (!needed) return;
    let live = true;
    fetch(dprUrl('/boq', projectId), {cache: 'no-store'}).then(r => (r.ok ? r.json() : null))
      .then(j => { if (live) setFindings(j?.findings ?? null); }).catch(() => {});
    return () => { live = false; };
  }, [projectId, needed]);
  return needed ? findings : null;
}
