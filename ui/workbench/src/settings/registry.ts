import type {ReactNode} from 'react';

/**
 * t12: Settings is a projection of contributions, after Hyperion ui-settings slots:
 *  - a section (settings.section) is one page in the nav rail, owned by the feature it configures;
 *  - a General row (settings.general.item) is one preference that needs no page of its own.
 * The shell owns no rows and no copy of its own. Models (t11, ModelsSection.tsx) is registered as an Admin-only section.
 */
/** available: optional server probe; the section stays hidden until it resolves true (My account hides when sign-in is off). */
export type SettingsSection = {id: string; order: number; label: string; adminOnly?: boolean; available?: () => Promise<boolean>; render: () => ReactNode};
export type GeneralItem = {id: string; order: number; render: () => ReactNode};

const sections: SettingsSection[] = [];
const generalItems: GeneralItem[] = [];

const put = <T extends {id: string; order: number}>(list: T[], e: T) => {
  const i = list.findIndex(x => x.id === e.id);
  if (i >= 0) list.splice(i, 1, e); else list.push(e);
  list.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
};

export const registerSection = (s: SettingsSection) => put(sections, s);
export const registerGeneralItem = (g: GeneralItem) => put(generalItems, g);
/** Sections a user can open: Admin-only sections are hidden from a Reviewer when sign-in is on; a section with a probe
 *  shows only once its id is in `available`. */
export const visibleSections = (canAdmin: boolean, available: ReadonlySet<string> = new Set()): readonly SettingsSection[] =>
  sections.filter(s => (!s.adminOnly || canAdmin) && (!s.available || available.has(s.id)));
/** Runs every registered probe; resolves to the ids whose probe said yes. A probe that throws counts as no. */
export const probeSections = async (): Promise<Set<string>> => {
  const ids = await Promise.all(sections.filter(s => s.available).map(s => s.available!().then(ok => (ok ? s.id : null), () => null)));
  return new Set(ids.filter((x): x is string => !!x));
};
export const listGeneralItems = (): readonly GeneralItem[] => generalItems;
