/** t12: settings document types and the pure mirror fold (kept JSX-free so node tests can import it). */
export type FieldSpec = {kind: 'enum'; values: string[]; default: string} | {kind: 'int'; min: number; max: number; default: number};
export type NamespaceView = {namespace: string; base: Record<string, unknown>; user: Record<string, unknown>; value: Record<string, unknown>;
  revision: number; writable: boolean; schema: Record<string, FieldSpec>};
export type SettingsDoc = Record<string, NamespaceView>;
/** Pure fold used by the provider and the tests: a write answer replaces its namespace only. */
export const foldView = (doc: SettingsDoc | null, v: NamespaceView | undefined): SettingsDoc | null => (doc && v ? {...doc, [v.namespace]: v} : doc);

