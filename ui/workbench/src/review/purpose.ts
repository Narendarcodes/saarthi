/** Spec 02 AC2.8: one line under each screen title saying what the screen is for. */
export const PURPOSE = {
  overview: 'What this DPR is, what it was read from, what the checks found and what you need to do next.',
  evaluation: 'Every check on this DPR in one work list: open a check to see both sides and record your decision.',
  byDocument: 'The checks grouped by the document they read, and the parts of the DPR no check covers yet.',
  byChainage: 'Checks placed along the road at the chainage their source states; project-wide checks are listed below.',
  observations: 'The register of draft observations with their source pages; export it to Excel to track replies.',
  letter: 'The formal letter to the consultant, written from the stored findings with each source; export Word or PDF.',
  runHistory: 'What happened on this project and when: imports, check runs, decisions and Ask questions.',
} as const;
export type PurposeId = keyof typeof PURPOSE;
