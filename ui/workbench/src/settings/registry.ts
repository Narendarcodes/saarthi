import type {ReactNode} from 'react';

/**
 * t12: Settings is a projection of contributions, after Hyperion ui-settings slots:
 *  - a section (settings.section) is one page in the nav rail, owned by the feature it configures;
 *  - a General row (settings.general.item) is one preference that needs no page of its own.
 * The shell owns no rows and no copy of its own. Models (t11, ModelsSection.tsx) is registered as an Admin-only section.
 */
export type SettingsSection = {id: string; order: number; label: string; adminOnly?: boolean; render: () => ReactNode};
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
/** Sections a user can open: Admin-only sections are hidden from a Reviewer when sign-in is on. */
export const visibleSections = (canAdmin: boolean): readonly SettingsSection[] => sections.filter(s => !s.adminOnly || canAdmin);
export const listGeneralItems = (): readonly GeneralItem[] => generalItems;
