/** Whether the Ask Saarthi panel is shown. Closing it is remembered per browser; it starts open. */
export const ASK_OPEN_KEY = 'hyperion.workbench.askOpen';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function readAskOpen(store: Store | undefined): boolean {
  try {
    return store?.getItem(ASK_OPEN_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function writeAskOpen(store: Store | undefined, open: boolean): void {
  try {
    store?.setItem(ASK_OPEN_KEY, String(open));
  } catch {
    /* storage blocked: the panel still opens and closes, it is just not remembered */
  }
}

/** Spec 01 AC1.6: Ask panel width on desktop, 320–720 px, remembered per browser. */
export const ASK_WIDTH_KEY = 'hyperion.workbench.askWidth';
export const ASK_WIDTH = {min: 320, max: 720, def: 380} as const;
export const clampAskWidth = (w: number) => Math.round(Math.min(ASK_WIDTH.max, Math.max(ASK_WIDTH.min, Number.isFinite(w) ? w : ASK_WIDTH.def)));

export function readAskWidth(store: Store | undefined): number {
  try {
    const v = Number(store?.getItem(ASK_WIDTH_KEY));
    return v ? clampAskWidth(v) : ASK_WIDTH.def;
  } catch {
    return ASK_WIDTH.def;
  }
}

export function writeAskWidth(store: Store | undefined, w: number): void {
  try { store?.setItem(ASK_WIDTH_KEY, String(clampAskWidth(w))); } catch { /* not remembered */ }
}
