/** Proposed severity words (IRC-based, officer confirms). */
export type FindingSeverity = 'Critical' | 'Major' | 'Minor' | 'Advisory';

/** Badge variant per severity: muted severity colours (UI-PLAN requirement 8). */
export const SEVERITY_VARIANT: Record<FindingSeverity, 'error' | 'warning' | 'info' | 'neutral'> = {
  Critical: 'error',
  Major: 'warning',
  Minor: 'info',
  Advisory: 'neutral',
};
