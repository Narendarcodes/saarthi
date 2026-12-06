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
