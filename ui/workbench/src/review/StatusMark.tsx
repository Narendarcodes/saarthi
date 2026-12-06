/** Status = icon + word (never colour alone). Inline SVG, no emoji. */
const PATHS: Record<string, string> = {
  fail: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm-2.5 4 5 5m0-5-5 5',
  pass: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM5 8.2l2 2 4-4.2',
  review: 'M8 2 14.5 13.5h-13L8 2Zm0 4.5v3.2m0 2v.1',
  unknown: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.3 6.2a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.7.6-.7 1.1v.3m0 1.9v.1',
  lock: 'M4.5 7.5h7v6h-7zM6 7.5V5.3a2 2 0 0 1 4 0v2.2',
};

export function kindOf(state: string): 'fail' | 'pass' | 'review' | 'unknown' {
  const s = state.toUpperCase();
  if (s.startsWith('FAIL')) return 'fail';
  if (s.startsWith('PASS')) return 'pass';
  if (s.includes('REVIEW')) return 'review';
  return 'unknown';
}

export function Icon({name}: {name: keyof typeof PATHS}) {
  return (
    <svg className="hy-w4-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function StatusMark({state}: {state: string}) {
  const k = kindOf(state);
  return (
    <span className="hy-w4-status" data-k={k}>
      <Icon name={k} />
      {state}
    </span>
  );
}
