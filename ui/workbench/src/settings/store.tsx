import {foldView, type SettingsDoc} from "./mirror";
export type {FieldSpec, NamespaceView, SettingsDoc} from "./mirror";
import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';

/**
 * t12: browser mirror of the settings document, after Hyperion ui-settings (settings-mirror + settings-scope).
 * One read at start (GET /api/dpr/settings); a write folds its answer back in with no re-read; a refused write
 * (409, changed elsewhere) folds in the latest view it returns. Scopes are per namespace.
 */
export type Op = {op: 'set'; path: string[]; value: unknown} | {op: 'unset'; path: string[]};
const H = {'content-type': 'application/json', 'x-saarthi-client': 'workbench'};

type Ctx = {doc: SettingsDoc | null; error: string | null; mutate: (ns: string, ops: Op[]) => Promise<boolean>};
const SettingsContext = createContext<Ctx>({doc: null, error: null, mutate: async () => false});

export function SettingsProvider({children}: {children: ReactNode}) {
  const [doc, setDoc] = useState<SettingsDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const docRef = useRef(doc); docRef.current = doc;
  useEffect(() => {
    fetch('/api/dpr/settings').then(r => r.json()).then(j => { if (j?.ok) setDoc(j.settings); else setError(j?.error ?? 'Settings unavailable'); })
      .catch(() => setError('Settings unavailable: the review engine is not running'));
  }, []);
  const mutate = useCallback(async (namespace: string, ops: Op[]) => {
    const cur = docRef.current?.[namespace];
    if (!cur) return false;
    const j = await fetch('/api/dpr/settings/mutate', {method: 'POST', headers: H, body: JSON.stringify({namespace, ops, expectedRevision: cur.revision})})
      .then(r => r.json()).catch(() => null);
    if (j?.view) setDoc(d => foldView(d, j.view));
    setError(j?.ok ? null : j?.error ?? 'Could not save the setting');
    return !!j?.ok;
  }, []);
  const value = useMemo(() => ({doc, error, mutate}), [doc, error, mutate]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export const useSettingsDoc = () => useContext(SettingsContext);

/** A namespace scope: resolved value (defaults until loaded), set / unset, writability. */
export function useSettingsScope<T extends Record<string, unknown>>(ns: string, fallback: T) {
  const {doc, error, mutate} = useSettingsDoc();
  const v = doc?.[ns];
  return {
    loaded: !!v,
    value: {...fallback, ...(v?.value ?? {})} as T,
    user: (v?.user ?? {}) as Partial<T>,
    writable: v?.writable ?? false,
    error,
    set: (field: keyof T & string, value: unknown) => mutate(ns, [{op: 'set', path: [field], value}]),
    unset: (field: keyof T & string) => mutate(ns, [{op: 'unset', path: [field]}]),
  };
}

export const THEME_DEFAULTS = {appearance: 'system' as 'light' | 'dark' | 'system', fontSize: 14};
export const ASK_DEFAULTS = {transcriptView: 'compact' as 'normal' | 'compact'};
