/** Answer part kinds and the heading a reader sees for each; component names never reach the screen. */
export const PART_KINDS = ['FindingList', 'EvidenceCard', 'ClauseQuote', 'ValueCompare', 'ObservationDraft', 'ClauseCompare', 'PriorityList', 'FindingCards'] as const;
export type PartKind = (typeof PART_KINDS)[number];

export const PART_LABEL: Record<PartKind, string> = {
  FindingList: 'Findings',
  EvidenceCard: 'Evidence',
  ClauseQuote: 'Clause',
  ValueCompare: 'Values compared',
  ObservationDraft: 'Draft observation',
  ClauseCompare: 'Clauses compared',
  PriorityList: 'What to look at first',
  FindingCards: 'Failed checks',
};
