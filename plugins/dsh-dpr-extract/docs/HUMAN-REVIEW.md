# Human review: how to make the test results gold

Why: the reference values were read by a frontier AI model, so they are "exploratory, not gold". A named human confirming a sample turns the accuracy numbers into evidence a jury can trust.

## What to review (about 45 minutes)
Two private files in Drive `Agent Workspace/hyperion/human_review/` (also `data-private/human_review/`):

1. **human_review.csv**: 40 values. Open the PDF at the page shown, look at the value, and fill:
   - `human_verdict`: `correct`, `wrong` or `missing`
   - `note`: the true value if the reference or the live value is wrong
   - `reviewer`, `date` (YYYY-MM-DD)
2. **findings_review.csv**: the 41 findings. For each Failed one, open the cited pages and fill `human_verdict`:
   - `real_issue`: the DPR really disagrees (goes in the observation letter)
   - `false_alarm`: Saarthi misread or missed rows
   - `needs_check`: needs a domain expert

## What happens next
- Put the filled files back in the same Drive folder. The agent copies them to `data-private/human_review/` and reruns `sidecar/scripts/eval_live_accuracy.py`, which applies your field verdicts and reports `human_overrides_applied`.
- Findings marked `false_alarm` become rule fixes (for example "0 rows listed" becomes Inconclusive) and `real_issue` ones are accepted in the Register so the Letter fills.
- Report wording after review: "precision X%, recall Y% on N values, reference read by a frontier model and confirmed by <reviewer>".

Rule: never put NHAI values in git. Only aggregates go in docs.
